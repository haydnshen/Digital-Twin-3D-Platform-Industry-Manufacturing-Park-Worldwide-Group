// ==========================================================================
// IIoT 数字孪生后端 · Express API + MQTT 采集入库
// --------------------------------------------------------------------------
// 能力：多基地资产树 / 测点台账 / 时序遥测 / 阈值告警闭环 / 工单 / 批量资产导入
// 设计：所有 SQL 参数化；启动时执行 db/init.sql (幂等迁移)；异常不致服务崩溃。
// ==========================================================================
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');
const { Pool } = require('pg');
const mqtt = require('mqtt');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const { BatchIngestor } = require('./lib/batch-ingestor');
const { createPlant, SITE_META } = require('./lib/plant');
const { syncPlantAssets } = require('./lib/plant-sync');
const { createPersistGate, startRetention } = require('./lib/telemetry-policy');
const multer = require('multer');
const { saveUploadedModel, useObjectStorage } = require('./lib/storage-adapter');
const { inspectModelFile, sha256File, decodeFilename } = require('./lib/model-file');
const fs = require('fs');
const crypto = require('crypto');
const XLSX = require('xlsx');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { registerMockApi, initMockData, MOCK_PUBLIC_PREFIXES } = require('./mock-api');

const app = express();
const PORT = process.env.PORT || 3000;

const genId = (prefix) => `${prefix}-${crypto.randomUUID()}`;
initMockData(genId);

// ==========================================================================
// Middleware
// ==========================================================================
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 1);
if (Number.isFinite(trustProxyHops) && trustProxyHops > 0) {
    app.set('trust proxy', trustProxyHops);
}
const trustCfHeader = process.env.TRUST_CF_HEADER === '1';
function getClientIp(req) {
    if (trustCfHeader) {
        const cfIp = req.headers['cf-connecting-ip'];
        if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.split(',')[0].trim();
    }
    return req.ip || 'unknown';
}

const corsOrigin = process.env.CORS_ORIGIN || '*';
if (process.env.NODE_ENV === 'production' && corsOrigin === '*') {
    console.error('[PROD] CORS_ORIGIN 不能为 *，请设置为具体前端域名');
    process.exit(1);
}
app.use(cors({ origin: corsOrigin, credentials: corsOrigin !== '*' }));

const helmetCsp = process.env.HELMET_CSP === 'strict';
app.use(helmet({
    contentSecurityPolicy: helmetCsp ? {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "blob:"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "blob:", "https://*.tile.openstreetmap.org"],
            fontSrc: ["'self'", "data:"],
            // blob:/data: —— GLB 内嵌贴图与上传前的本地预览都经由 fetch(blob:) 读取
            connectSrc: ["'self'", "ws:", "wss:", "blob:", "data:"],
            workerSrc: ["'self'", "blob:"],
            childSrc: ["'self'", "blob:"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            frameAncestors: ["'self'"],
        },
    } : false,
    crossOriginEmbedderPolicy: false,
}));

// 通用 API 限流（仅作用于 /api，避免静态资源/WASM/GeoJSON/GLB 和 /healthz 触发 429）
const generalLimiter = rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
    max: Number(process.env.RATE_LIMIT_MAX || 100),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => getClientIp(req),
    handler: (req, res) => res.status(429).json({ error: 'rate_limited', message: '请求过于频繁，请稍后再试' }),
});
app.use('/api', generalLimiter);

// 登录接口严格限流
const authLimiter = rateLimit({
    windowMs: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS || 900000),
    max: Number(process.env.AUTH_RATE_LIMIT_MAX || 5),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => getClientIp(req),
    skipSuccessfulRequests: false,
    handler: (req, res) => res.status(429).json({ error: 'too_many_attempts', message: '登录尝试过多，请 15 分钟后再试' }),
});
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);

app.use(morgan('dev'));
app.use(express.json({ limit: '5mb' }));

// 静态托管前端 (容器内 /app/public；本地开发回退 ../frontend)
const frontendPath = process.env.FRONTEND_PATH || path.join(__dirname, 'public');
const webDist = process.env.WEB_DIST || path.join(__dirname, '..', 'web', 'dist');
const modelUploadRoot = path.resolve(process.env.MODEL_UPLOAD_ROOT || path.join(__dirname, 'storage', 'model-uploads'));

// 导入模板仍由旧 frontend/templates 提供
app.use('/templates', express.static(path.join(frontendPath, 'templates')));
const modelsRoot = path.resolve(frontendPath, 'models');
app.use('/models', (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !/\.gltf$/i.test(req.path)) return next();
    let relPath;
    try {
        relPath = decodeURIComponent(req.path).replace(/^\/+/, '');
    } catch {
        return next();
    }
    const target = path.resolve(modelsRoot, relPath);
    if (!target.startsWith(modelsRoot + path.sep)) return next();
    if (fs.existsSync(target)) return next();
    const glbTarget = target.replace(/\.gltf$/i, '.glb');
    if (glbTarget.startsWith(modelsRoot + path.sep) && fs.existsSync(glbTarget)) {
        res.type('model/gltf-binary');
        return res.sendFile(glbTarget);
    }
    return next();
});
app.use('/models', express.static(modelsRoot));
// 每次上传都是新目录，URL 不复用，可长缓存；缺失走下方统一 404
app.use('/uploaded-models', express.static(modelUploadRoot, { immutable: true, maxAge: '1h' }));
// 前端入口 index.html 禁止缓存：容器重建后 JS/CSS 带内容 hash 变化，
// 若浏览器缓存旧 index.html 会引用已失效的旧 hash 导致白屏。强制每次重新校验入口。
app.use((req, res, next) => {
    if (req.path === '/' || req.path === '/index.html' || req.path === '/twin' || req.path === '/twin/') {
        res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.set('Pragma', 'no-cache');
        res.set('Expires', '0');
    }
    next();
});
// Vite 产物 /assets/* 文件名带内容 hash → 永久缓存。
// 不存在的文件必须 404：若回退到 index.html，旧 hash 引用会拿到 HTML 导致白屏。
const hashedAssets = express.static(path.join(webDist, 'assets'), { immutable: true, maxAge: '365d' });
const missingAsset = (req, res) => res.status(404).set('Cache-Control', 'no-store').type('text/plain').send('Not found');
app.use(['/assets', '/twin/assets'], hashedAssets, missingAsset);
// 根路径 / 直接托管新版前端(web/dist)；/twin 保留为兼容别名。旧版 frontend/ 已退役。
const webStatic = express.static(webDist, {
    setHeaders: (res, file) => { if (file.endsWith('.html')) res.set('Cache-Control', 'no-cache, no-store, must-revalidate'); },
});
app.use(webStatic);
app.use('/twin', webStatic);
// 模型与海报同理：缺失时返回 404，不能回退成 200 的首页 HTML
app.use(['/models', '/uploaded-models', '/posters', '/twin/posters'], missingAsset);

// ==========================================================================
// PostgreSQL Pool
// ==========================================================================
const pool = new Pool({
    host: process.env.PGHOST,
    port: process.env.PGPORT,
    database: process.env.PGDATABASE,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    max: Number(process.env.PG_POOL_MAX || 10),
});

// 数据库重启/断网时 pg 会在连接对象上抛 'error'；无人监听则整个进程退出。
// idle 连接走 pool 事件；已借出的连接 (事务进行中) 需要逐个挂监听。坏连接由 pool 自行剔除。
pool.on('error', (err) => console.error('[DB] idle connection lost:', err.message));
pool.on('connect', (client) => client.on('error', () => {}));

const q = (text, params) => pool.query(text, params);

// 批量遥测摄入器
const batchIngestor = new BatchIngestor(pool, {
    batchSize: Number(process.env.BATCH_INGEST_SIZE || 100),
    flushMs: Number(process.env.BATCH_INGEST_FLUSH_MS || 500),
});
batchIngestor.setAlarmEvaluator(evaluateAlarms);

// 包装异步路由，统一捕获异常 -> 500 (避免未处理 Promise 拒绝)
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
    console.error(`[API] ${req.method} ${req.path} error:`, err.message);
    if (!res.headersSent) res.status(500).json({ error: 'internal_error', message: err.message });
});

// 简单输入校验辅助
const SAFE_ID_RE = /^[a-zA-Z0-9_.\-:]+$/;
const SAFE_CODE_RE = /^[a-zA-Z0-9_\-]+$/;
const SAFE_NAME_RE = /^[\u4e00-\u9fa5a-zA-Z0-9_\-\s().\/]+$/;
function validateString(value, { required = false, max = 200, pattern = null, label = '字段' } = {}) {
    if (value === undefined || value === null || value === '') {
        if (required) return `${label} 不能为空`;
        return null;
    }
    const s = String(value).trim();
    if (s.length > max) return `${label} 长度不能超过 ${max}`;
    if (pattern && !pattern.test(s)) return `${label} 包含非法字符`;
    return null;
}
function badRequest(res, message) {
    return res.status(400).json({ error: 'bad_request', message });
}

function getPagination(req, { defaultLimit = 100, maxLimit = 1000 } = {}) {
    let limit = Math.min(parseInt(req.query.limit, 10) || defaultLimit, maxLimit);
    if (limit < 1) limit = defaultLimit;
    let offset = parseInt(req.query.offset, 10) || 0;
    if (offset < 0) offset = 0;
    return { limit, offset };
}

async function countTotal(baseSql, params) {
    const countSql = `SELECT COUNT(*)::int AS n FROM (${baseSql}) _c`;
    const { rows } = await q(countSql, params);
    return rows[0]?.n || 0;
}

// ==========================================================================
// 鉴权与 RBAC (单租户, 4 角色: SUPER_ADMIN/ADMIN/OPERATOR/VIEWER)
// ==========================================================================
const JWT_SECRET = process.env.JWT_SECRET || 'dev-insecure-secret-change-me';
const JWT_EXPIRES = process.env.JWT_EXPIRES || '12h';
if (!process.env.JWT_SECRET) console.warn('[AUTH] JWT_SECRET 未设置，使用不安全的开发默认值，请在 .env 配置！');

const ROLES = ['SUPER_ADMIN', 'ADMIN', 'OPERATOR', 'VIEWER'];
const ADMIN_UP = ['SUPER_ADMIN', 'ADMIN'];
const OPS_UP = ['SUPER_ADMIN', 'ADMIN', 'OPERATOR'];
const DEMO_PUBLIC_SLOT_BINDING = process.env.DEMO_PUBLIC_SLOT_BINDING === '1';
const ALLOW_PUBLIC_DEMO_IN_PROD = process.env.ALLOW_PUBLIC_DEMO_IN_PROD === '1';
const ALLOW_PUBLIC_REGISTER = process.env.ALLOW_PUBLIC_REGISTER === '1'
    || (process.env.ALLOW_PUBLIC_REGISTER !== '0' && process.env.NODE_ENV !== 'production');
const PUBLIC_DEMO_GETS = process.env.PUBLIC_DEMO_GETS === '1'
    || (process.env.PUBLIC_DEMO_GETS !== '0' && process.env.NODE_ENV !== 'production');
const ALWAYS_PUBLIC_GETS = new Set(['/auth/options', '/geocode', '/readiness', '/sites/geo', '/site-search']);
const DEMO_PUBLIC_GET_PREFIXES = ['/assets/', '/topic-layers', '/stations', '/energy', '/model-versions', '/site-overview', '/inspection-routes', '/safety-fences', '/safety-permits', '/camera-assets', '/scada-adapters',
    '/spare-parts', '/alarm-rules', '/alarm-notifications', '/predictive-warnings',
    '/process-point-tags', '/trend-groups', '/operation-tickets', '/process-boards',
    '/carbon-emissions', '/energy-optimization', '/energy-benchmarks',
    '/gas-monitor-points', '/fire-facilities', '/emergency-plans', '/personnel-positions', '/evacuation-routes',
    '/pipe-segments', '/manholes', '/cctv-inspections',
    '/video-recordings', '/ai-behavior-events', '/camera-presets', '/cameras/',
    '/inspection-tasks', '/inspector-tracks', '/inspection-reports',
    '/preventive-maintenance', '/workorder-kpis', '/knowledge-articles',
    '/custom-dashboards', '/correlation-analyses', '/process-simulations', '/data-exports',
    '/system-dictionaries', '/role-permissions', '/bim-mappings', '/sso-providers',
    '/lab-records', '/instrument-calibrations', '/regulatory-reports',
    '/dosing-stations', '/chemical-inventory', '/chemical-consumption',
    '/weather', '/personnel-summary', '/compliance-summary', '/bigscreen/',
    // mock API public GET prefixes
    '/spare-parts', '/alarm-rules', '/alarm-notifications', '/predictive-warnings',
    '/process-point-tags', '/trend-groups', '/operation-tickets', '/process-boards',
    '/carbon-emissions', '/energy-optimization', '/energy-benchmarks',
    '/gas-monitor-points', '/fire-facilities', '/emergency-plans', '/personnel-positions', '/evacuation-routes',
    '/pipe-segments', '/manholes', '/cctv-inspections',
    '/video-recordings', '/ai-behavior-events', '/camera-presets', '/cameras/',
    '/inspection-tasks', '/inspector-tracks', '/inspection-reports',
    '/preventive-maintenance', '/workorder-kpis', '/knowledge-articles',
    '/custom-dashboards', '/correlation-analyses', '/process-simulations', '/data-exports',
    '/system-dictionaries', '/role-permissions', '/bim-mappings', '/sso-providers',
    '/lab-records', '/instrument-calibrations', '/regulatory-reports',
    '/dosing-stations', '/chemical-inventory', '/chemical-consumption',
    '/weather', '/personnel-summary', '/compliance-summary',
];
const DEMO_PUBLIC_GET_EXACT = new Set(['/assets', '/assets/tree', '/alarms', '/live/snapshot']);

// ==========================================================================
// 生产环境启动前强制校验
// ==========================================================================
function validateProductionConfig() {
    if (process.env.NODE_ENV !== 'production') return;
    const errors = [];
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
        errors.push('JWT_SECRET 未设置或长度不足 32 位');
    }
    if (!process.env.CORS_ORIGIN || process.env.CORS_ORIGIN === '*' || process.env.CORS_ORIGIN === '<MUST_SET_IN_PROD>') {
        errors.push('CORS_ORIGIN 必须设置为具体前端域名，生产禁止 *');
    }
    if (!process.env.SEED_PASSWORD || process.env.SEED_PASSWORD === 'Twin@2026' || process.env.SEED_PASSWORD === '<MUST_SET_IN_PROD>') {
        errors.push('SEED_PASSWORD 未设置或仍为默认/占位值');
    }
    if (process.env.PUBLIC_DEMO_GETS !== '0') {
        if (ALLOW_PUBLIC_DEMO_IN_PROD && process.env.PUBLIC_DEMO_GETS === '1') {
            console.warn('[PROD-DEMO] 已显式启用 ALLOW_PUBLIC_DEMO_IN_PROD=1 + PUBLIC_DEMO_GETS=1：仅放行公开只读 GET 接口，所有写操作仍受 JWT/RBAC 保护。');
        } else {
            errors.push('PUBLIC_DEMO_GETS 在生产环境必须为 0（若为公开只读演示站，需同时设置 ALLOW_PUBLIC_DEMO_IN_PROD=1 和 PUBLIC_DEMO_GETS=1）');
        }
    }
    if (process.env.DEMO_PUBLIC_SLOT_BINDING === '1') {
        errors.push('DEMO_PUBLIC_SLOT_BINDING 在生产环境必须为 0');
    }
    ['POSTGRES_PASSWORD', 'PGPASSWORD', 'MQTT_PASSWORD', 'EMQX_DASHBOARD_PASSWORD'].forEach((k) => {
        const v = process.env[k];
        if (!v || v === '<MUST_SET_IN_PROD>' || v.length < 12) {
            errors.push(`${k} 未设置、为占位符或长度不足 12 位`);
        }
    });
    // demo 设备密码：置空=跳过 demo 设备创建(合法, 生产推荐)；非空则须强随机(≥12 位)，
    // 否则弱口令(如 device_2026)会被写入 EMQX 内置库成为有效 MQTT 凭证。
    const _ddp = process.env.DEVICE_DEMO_PASSWORD;
    if (_ddp && (_ddp === 'device_2026' || _ddp === '<MUST_SET_IN_PROD>' || _ddp === '<MUST_SET_IN_PROD_OR_EMPTY>' || _ddp.length < 12)) {
        errors.push('DEVICE_DEMO_PASSWORD 若启用(非空)须为强随机值(≥12 位)；置空则跳过 demo 设备');
    }
    if (errors.length) {
        console.error('\n[PROD] 生产环境配置校验失败，拒绝启动：');
        for (const e of errors) console.error('  - ' + e);
        console.error('请参考 .env.example 填写真实生产配置。\n');
        process.exit(1);
    }
}
validateProductionConfig();

// 写操作角色规则 (path 为去掉 /api 前缀后的相对路径)；GET 默认任意登录用户(含 VIEWER)可读
const WRITE_RULES = [
    { test: (m, p) => p.startsWith('/models/stations'), roles: ADMIN_UP },       // 站房模型管理(含查询)仅管理员
    { test: (m, p) => p.startsWith('/users'), roles: ['SUPER_ADMIN'] },          // 用户管理(含查询)仅开发方
    { test: (m, p) => m === 'POST' && p.startsWith('/assets/import'), roles: ADMIN_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/assets(\/|$)/.test(p), roles: ADMIN_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/points(\/|$)/.test(p), roles: ADMIN_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/edge-gateways(\/|$)/.test(p), roles: ADMIN_UP },
    { test: (m, p) => ['POST','PATCH','PUT'].includes(m) && /^\/supplier-packages(\/|$)/.test(p), roles: ADMIN_UP },
    { test: (m, p) => ['POST','PATCH','PUT'].includes(m) && /^\/(model-uploads|model-versions|models)(\/|$)/.test(p), roles: ADMIN_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/view-presets(\/|$)/.test(p), roles: ADMIN_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/scene-annotations(\/|$)/.test(p), roles: OPS_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/inspection-routes(\/|$)/.test(p), roles: OPS_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/inspection-routes\/.+\/records/.test(p), roles: OPS_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/safety-fences(\/|$)/.test(p), roles: ADMIN_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/safety-permits(\/|$)/.test(p), roles: OPS_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/camera-assets(\/|$)/.test(p), roles: ADMIN_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/scada-adapters(\/|$)/.test(p), roles: ADMIN_UP },
    { test: (m, p) => m === 'PATCH' && /^\/alarms\//.test(p), roles: OPS_UP },
    { test: (m, p) => m === 'POST' && /^\/alarms\/.+\/workorder$/.test(p), roles: OPS_UP },
    { test: (m, p) => ['POST','PATCH','PUT'].includes(m) && /^\/workorders(\/|$)/.test(p), roles: OPS_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/spare-parts(\/|$)/.test(p), roles: OPS_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/inspection-tasks(\/|$)/.test(p), roles: OPS_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/inspector-tracks(\/|$)/.test(p), roles: OPS_UP },
    { test: (m, p) => ['POST','PATCH','PUT','DELETE'].includes(m) && /^\/inspection-reports(\/|$)/.test(p), roles: OPS_UP },
];

// 匿名访问公开 GET 时，响应里不得带任何口令字段 (如 assets.parameters.comm.password)，
// 也不带模型上传者账号与原始文件名 (常含客户/项目名称)
const GUEST_HIDDEN_KEYS = new Set(['password', 'password_hash', 'originalName', 'uploadedBy', 'versionNote']);
function hideSecretsFromGuest(req, res) {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) {
        try { jwt.verify(h.slice(7), JWT_SECRET); return; } catch { /* 视为访客 */ }
    }
    res.json = (body) => res.type('application/json')
        .send(JSON.stringify(body, (key, value) => (GUEST_HIDDEN_KEYS.has(key) ? undefined : value)));
}

// 当前方法+路径是否有已注册的接口 (仅用于给不存在的 GET 返回 404 而非 401；不参与放行判断)
function apiRouteExists(req) {
    const method = req.method === 'HEAD' ? 'get' : req.method.toLowerCase();
    const full = req.baseUrl + req.path;
    return app._router.stack.some((l) => l.route && l.route.path !== '*' && l.route.methods[method] && l.match(full));
}

// /api 总守卫：除登录外都需有效 JWT；命中写规则再按角色校验
function apiGuard(req, res, next) {
    // 公开放行：登录、地理编码代理、基地经纬度(地图定位用)
    if (req.method === 'POST' && (req.path === '/auth/login' || req.path === '/auth/register')) return next();
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (isRead && (ALWAYS_PUBLIC_GETS.has(req.path) || (PUBLIC_DEMO_GETS
        && (DEMO_PUBLIC_GET_EXACT.has(req.path) || DEMO_PUBLIC_GET_PREFIXES.some((prefix) => req.path.startsWith(prefix)))))) {
        hideSecretsFromGuest(req, res);
        return next();
    }
    if (DEMO_PUBLIC_SLOT_BINDING && req.method === 'PATCH' && /^\/assets\/[^/]+\/slot-binding$/.test(req.path)) return next();
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) {
        if (isRead && !apiRouteExists(req)) return res.status(404).json({ error: 'not_found' });
        return res.status(401).json({ error: 'unauthorized', message: '需要登录' });
    }
    try {
        req.user = jwt.verify(token, JWT_SECRET);
    } catch {
        return res.status(401).json({ error: 'invalid_token', message: '登录已过期，请重新登录' });
    }
    // 首次登录强制改密：must_change_password=true 的 token 只能访问改密接口
    if (req.user.mustChangePassword && !(req.path === '/auth/change-password' && req.method === 'POST')) {
        return res.status(403).json({ error: 'must_change_password', message: '首次登录或密码重置后，请先修改密码' });
    }
    for (const r of WRITE_RULES) {
        if (r.test(req.method, req.path)) {
            if (!r.roles.includes(req.user.role)) return res.status(403).json({ error: 'forbidden', message: '权限不足' });
            break;
        }
    }
    next();
}

const signToken = (u) => jwt.sign(
    { sub: u.id, username: u.username, role: u.role, name: u.display_name, mustChangePassword: u.must_change_password },
    JWT_SECRET, { expiresIn: JWT_EXPIRES });

// 启动时种子默认账号 (仅当 users 表为空)：super(SUPER_ADMIN) + admin(ADMIN)
async function seedUsers() {
    try {
        const { rows } = await q('SELECT COUNT(*)::int AS n FROM users');
        if (rows[0].n > 0) return;
        const pw = process.env.SEED_PASSWORD || 'Twin@2026';
        await q(`INSERT INTO users (id, username, password_hash, role, display_name, must_change_password)
                 VALUES ($1,'super',$2,'SUPER_ADMIN','开发方超级管理员',TRUE),
                        ($3,'admin',$4,'ADMIN','客户管理员',TRUE)`,
            [genId('user'), bcrypt.hashSync(pw, 10), genId('user'), bcrypt.hashSync(pw, 10)]);
        console.warn('[AUTH] 已创建初始账号 super/admin（初始密码取自 SEED_PASSWORD，不写入日志）—— 请首次登录后立即修改！');
    } catch (err) {
        console.error('[AUTH] seedUsers error:', err.message);
    }
}

// ==========================================================================
// 启动时执行 init.sql (单一数据源 / 幂等迁移)，找不到时回退最小建表
// ==========================================================================
async function applySchema() {
    const candidates = [
        process.env.DB_INIT_SQL,
        path.join(__dirname, 'db', 'init.sql'),
        path.join(__dirname, '..', 'db', 'init.sql'),
        '/app/db/init.sql',
    ].filter(Boolean);

    for (const file of candidates) {
        try {
            if (fs.existsSync(file)) {
                const sql = fs.readFileSync(file, 'utf8');
                await pool.query(sql);
                console.log(`[DB] Schema applied from ${file}`);
                return true;
            }
        } catch (err) {
            console.error(`[DB] Failed applying schema from ${file}:`, err.message);
        }
    }
    console.warn('[DB] init.sql not found; assuming Postgres initdb already applied schema.');
    return false;
}

// ==========================================================================
// 测点阈值缓存 (海量设备下避免逐条消息查库；定期刷新 + 导入后刷新)
//   key: `${asset_code}::${metric_name}` -> { pointCode, warnHigh, warnLow, alarmHigh, alarmLow, unit }
// ==========================================================================
let thresholdCache = new Map();
async function refreshThresholdCache() {
    try {
        const { rows } = await q(`
            SELECT a.asset_code, p.point_code, p.metric_name, p.unit, p.attributes->>'label' AS label,
                   p.warn_low, p.warn_high, p.alarm_low, p.alarm_high, a.name AS asset_name
            FROM telemetry_points p
            JOIN assets a ON a.id = p.asset_id
            WHERE p.warn_low IS NOT NULL OR p.warn_high IS NOT NULL
               OR p.alarm_low IS NOT NULL OR p.alarm_high IS NOT NULL
        `);
        const next = new Map();
        for (const r of rows) {
            next.set(`${r.asset_code}::${r.metric_name}`, {
                pointCode: r.point_code,
                assetName: r.asset_name,
                label: r.label,
                unit: r.unit,
                warnLow: r.warn_low, warnHigh: r.warn_high,
                alarmLow: r.alarm_low, alarmHigh: r.alarm_high,
            });
        }
        thresholdCache = next;
        console.log(`[ALARM] Threshold cache refreshed: ${next.size} metric(s)`);
    } catch (err) {
        console.error('[ALARM] refreshThresholdCache error:', err.message);
    }
}

// 评估单个测点值，返回越限级别 'ALARM' | 'WARN' | null
function evaluateThreshold(t, value) {
    const hi = (x) => x !== null && x !== undefined;
    if (hi(t.alarmHigh) && value >= Number(t.alarmHigh)) return { level: 'ALARM', threshold: `>= ${t.alarmHigh}` };
    if (hi(t.alarmLow) && value <= Number(t.alarmLow)) return { level: 'ALARM', threshold: `<= ${t.alarmLow}` };
    if (hi(t.warnHigh) && value >= Number(t.warnHigh)) return { level: 'WARN', threshold: `>= ${t.warnHigh}` };
    if (hi(t.warnLow) && value <= Number(t.warnLow)) return { level: 'WARN', threshold: `<= ${t.warnLow}` };
    return null;
}

// 入库时的告警闭环：越限则开启告警(去重)，恢复正常则自动关闭。整批处理，SQL 次数与测点数无关。
async function evaluateAlarms(client, items) {
    const breaches = [];
    const recovered = [];
    for (const { assetCode, metricName, metricValue } of items) {
        const t = thresholdCache.get(`${assetCode}::${metricName}`);
        if (!t) continue;
        const breach = evaluateThreshold(t, metricValue);
        if (!breach) {
            recovered.push({ asset_code: assetCode, point_code: t.pointCode });
            continue;
        }
        breaches.push({
            id: genId('alm'), asset_code: assetCode, point_code: t.pointCode, metric_name: metricName,
            title: `${t.assetName || assetCode} · ${t.label || metricName} ${breach.level === 'ALARM' ? '告警' : '预警'}`,
            level: breach.level, value_text: `${metricValue}${t.unit || ''}`, threshold_text: breach.threshold,
        });
    }
    // 恢复正常：自动关闭该资产该测点的未关闭阈值告警
    if (recovered.length) {
        await client.query(`
            UPDATE alarm_events ae SET status='CLOSED', closed_at=NOW(), updated_at=NOW()
            FROM jsonb_to_recordset($1::jsonb) AS x(asset_code text, point_code text)
            WHERE ae.asset_code = x.asset_code AND ae.point_code = x.point_code
              AND ae.status <> 'CLOSED' AND ae.source = 'threshold'
        `, [JSON.stringify(recovered)]);
    }
    if (breaches.length) {
        const rows = JSON.stringify(breaches);
        // 级别变化 (预警<->告警)：关闭旧级别，同一测点只保留当前级别
        await client.query(`
            UPDATE alarm_events ae SET status='CLOSED', closed_at=NOW(), updated_at=NOW()
            FROM jsonb_to_recordset($1::jsonb) AS x(asset_code text, point_code text, level text)
            WHERE ae.asset_code = x.asset_code AND ae.point_code = x.point_code AND ae.level <> x.level
              AND ae.status <> 'CLOSED' AND ae.source = 'threshold'
        `, [rows]);
        // 依赖部分唯一索引 uq_alarm_open 去重 (同资产+测点+级别 仅一条未关闭)
        await client.query(`
            INSERT INTO alarm_events (id, asset_code, point_code, metric_name, title, level, status, source, value_text, threshold_text)
            SELECT x.id, x.asset_code, x.point_code, x.metric_name, x.title, x.level, 'OPEN', 'threshold', x.value_text, x.threshold_text
            FROM jsonb_to_recordset($1::jsonb) AS x(id text, asset_code text, point_code text, metric_name text,
                                                   title text, level text, value_text text, threshold_text text)
            ON CONFLICT (asset_code, point_code, level) WHERE status <> 'CLOSED' DO NOTHING
        `, [rows]);
    }
}

// ==========================================================================
// 启动时经 EMQX REST API 幂等创建 MQTT 服务账号 (均非 superuser)
// 设备账号在首次上线时动态创建并写入 built_in_database 授权源。
// ==========================================================================
let emqxAuthToken = null;
let emqxApiBase = null;

async function emqxLogin() {
    if (!emqxApiBase) emqxApiBase = process.env.EMQX_API;
    const dashUser = process.env.EMQX_DASHBOARD_USER || 'admin';
    const dashPw = process.env.EMQX_DASHBOARD_PASSWORD;
    if (!emqxApiBase || !dashPw) return null;
    for (let attempt = 1; attempt <= 10; attempt++) {
        try {
            const login = await fetch(`${emqxApiBase}/login`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: dashUser, password: dashPw }),
            });
            if (!login.ok) throw new Error(`login ${login.status}`);
            const { token } = await login.json();
            emqxAuthToken = token;
            return token;
        } catch (e) {
            if (attempt === 10) { console.error('[MQTT] EMQX login 最终失败:', e.message); return null; }
            await new Promise((res) => setTimeout(res, 2000));
        }
    }
    return null;
}

async function ensureMqttUsers({ syncPasswordOnConflict = false } = {}) {
    const base = process.env.EMQX_API;
    const dashPw = process.env.EMQX_DASHBOARD_PASSWORD;
    if (!base || !dashPw || !process.env.MQTT_PASSWORD) {
        console.warn('[MQTT] 未配置 EMQX_API/凭证，跳过 MQTT 用户初始化 (EMQX 可能仍匿名)');
        return true;
    }
    try {
        const token = await emqxLogin();
        if (!token) return false;
        const authId = 'password_based:built_in_database';
        const users = [
            // backend_ingestor 不再 superuser，权限由 emqx/acl.conf 限制
            { user_id: process.env.MQTT_USERNAME || 'backend_ingestor', password: process.env.MQTT_PASSWORD, is_superuser: false },
            { user_id: 'backend_cmd_publisher', password: process.env.MQTT_PASSWORD, is_superuser: false },
        ];
        if (process.env.DEVICE_DEMO_PASSWORD) {
            users.push({ user_id: 'air_compressor_02', password: process.env.DEVICE_DEMO_PASSWORD, is_superuser: false });
        }
        let ok = true;
        for (const u of users) {
            const r = await fetch(`${base}/authentication/${authId}/users`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify(u),
            });
            if (r.status === 201) {
                console.log(`[MQTT] 已创建 MQTT 用户 ${u.user_id}`);
            } else if (r.status === 409) {
                if (syncPasswordOnConflict) {
                    const upd = await fetch(`${base}/authentication/${authId}/users/${encodeURIComponent(u.user_id)}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                        body: JSON.stringify({ password: u.password, is_superuser: false }),
                    });
                    if (upd.ok) {
                        console.log(`[MQTT] 已同步 MQTT 用户密码 ${u.user_id}`);
                    } else {
                        ok = false;
                        console.warn(`[MQTT] 同步用户密码 ${u.user_id} 返回 ${upd.status}: ${await upd.text()}`);
                    }
                } else {
                    console.log(`[MQTT] MQTT 用户已存在 ${u.user_id}`);
                }
            } else {
                ok = false;
                console.warn(`[MQTT] 创建用户 ${u.user_id} 返回 ${r.status}: ${await r.text()}`);
            }
        }

        // 演示设备 air_compressor_02 需要发布权限：写入 built_in_database 授权规则
        // （动态设备的同类授权在 ensureDeviceMqttUser 中完成；这里让 README 的
        //  mosquitto_pub 演示账号在首次启动后即可直接发布，不再需要先“收到一条消息”）
        if (process.env.DEVICE_DEMO_PASSWORD) {
            try {
                const ruleRes = await fetch(`${base}/authorization/sources/built_in_database/rules/users`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body: JSON.stringify([{
                        username: 'air_compressor_02',
                        rules: [
                            { topic: 'factory/zoneB/compressor2/telemetry', permission: 'allow', action: 'publish', qos: [0, 1, 2], retain: 'all' },
                            { topic: 'factory/+/+/telemetry', permission: 'allow', action: 'publish', qos: [0, 1, 2], retain: 'all' },
                            { topic: 'factory/+/+/+/+/telemetry', permission: 'allow', action: 'publish', qos: [0, 1, 2], retain: 'all' },
                        ],
                    }]),
                });
                if (ruleRes.status === 204 || ruleRes.status === 201) {
                    console.log('[MQTT] 已授权演示设备 air_compressor_02 发布遥测');
                } else {
                    console.warn(`[MQTT] 授权演示设备 air_compressor_02 返回 ${ruleRes.status}: ${await ruleRes.text()}`);
                }
            } catch (e) {
                console.warn('[MQTT] 授权演示设备失败:', e.message);
            }
        }
        return ok;
    } catch (err) {
        console.error('[MQTT] ensureMqttUsers 失败:', err.message);
        return false;
    }
}

// 设备首次上线时动态创建 MQTT 用户并授权其仅可发布自身遥测 topic
const provisionedDeviceUsers = new Set();
async function ensureDeviceMqttUser(deviceId) {
    const base = process.env.EMQX_API;
    const devicePw = process.env.DEVICE_DEMO_PASSWORD;
    if (!base || !devicePw || !deviceId || provisionedDeviceUsers.has(deviceId)) return;
    if (plant?.has(deviceId)) return; // 园区模型编码由仿真器用统一账号发布，不逐个开 EMQX 账号
    const token = emqxAuthToken || await emqxLogin();
    if (!token) return;
    const authId = 'password_based:built_in_database';
    try {
        // 1. 创建/更新设备用户（所有设备复用同一密码策略；生产建议为每个设备生成独立密码并安全分发）
        const userRes = await fetch(`${base}/authentication/${authId}/users`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ user_id: deviceId, password: devicePw, is_superuser: false }),
        });
        if (userRes.status === 201 || userRes.status === 409) {
            provisionedDeviceUsers.add(deviceId);
        } else {
            console.warn(`[MQTT] 创建设备用户 ${deviceId} 返回 ${userRes.status}: ${await userRes.text()}`);
            return;
        }
        // 2. 写入授权规则：仅允许发布遥测 topic（3 段与 5 段兼容）
        // EMQX 5.3 built_in_database 规则端点：/rules/users，请求体为 [{username, rules: [...]}]
        const ruleRes = await fetch(`${base}/authorization/sources/built_in_database/rules/users`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify([{
                username: deviceId,
                rules: [
                    { topic: 'factory/+/+/telemetry', permission: 'allow', action: 'publish', qos: [0, 1, 2], retain: 'all' },
                    { topic: 'factory/+/+/+/+/telemetry', permission: 'allow', action: 'publish', qos: [0, 1, 2], retain: 'all' },
                ],
            }]),
        });
        if (ruleRes.status === 204 || ruleRes.status === 201) {
            console.log(`[MQTT] 已授权设备 ${deviceId} 发布遥测`);
        } else {
            console.warn(`[MQTT] 授权设备 ${deviceId} 返回 ${ruleRes.status}: ${await ruleRes.text()}`);
        }
    } catch (e) {
        console.warn(`[MQTT] ensureDeviceMqttUser(${deviceId}) 失败:`, e.message);
    }
}

// ==========================================================================
// 园区模型 (实时缓存) 与落库节流
// ==========================================================================
let plant = null;
async function initPlant() {
    try {
        plant = await createPlant();
        console.log(`[PLANT] 模型已加载: ${plant.siteCodes().join(', ')} (${plant.codes.size} 个编码)`);
        for (const code of plant.siteCodes()) plant.energy(code); // 预热：首个请求不必现算曲线与峰值
    } catch (err) {
        console.error('[PLANT] 模型加载失败，/api/live/snapshot 不可用:', err.message);
        return;
    }
    if (process.env.DEMO_PLANT_SYNC !== '1') return;
    try {
        await syncPlantAssets(pool, plant.M);
    } catch (err) {
        console.error('[PLANT] 资产同步失败:', err.message);
    }
}

// 台账类接口 (概览/能源/专题/站点搜索) 只在演示或开发环境用模型数字；正式生产一律查真实时序库
const PLANT_FIGURES = process.env.DEMO_PLANT_SYNC === '1' || process.env.NODE_ENV !== 'production';
const demoPlant = () => (PLANT_FIGURES ? plant : null);

const PERSIST_MS = Number(process.env.TELEMETRY_PERSIST_MS || 0);
const shouldPersist = createPersistGate(PERSIST_MS);

// ==========================================================================
// MQTT 采集入库（模型加载、资产同步、EMQX 用户初始化都完成后才由 start() 连接，并支持自愈重连）
// ==========================================================================
const mqttUrl = process.env.MQTT_URL || 'mqtt://emqx:1883';
const mqttTopic = process.env.MQTT_TOPIC || 'factory/+/+/telemetry';
const useSharedSub = process.env.MQTT_USE_SHARED_SUBSCRIPTION === 'true' || process.env.MQTT_USE_SHARED_SUBSCRIPTION === '1';
const clientId = `backend_ingestor_${Math.random().toString(16).slice(2, 10)}`;
const subscribeTopic = useSharedSub ? `$share/ingest/${mqttTopic.replace(/^\$share\/[^/]+\//, '')}` : mqttTopic;

let mqttClient = null;
let isShuttingDown = false;
let mqttFallbackReconnectTimer = null;
let mqttReprovisioning = false;
let lastMqttReprovisionAt = 0;

function clearMqttFallbackTimer() {
    if (mqttFallbackReconnectTimer) {
        clearTimeout(mqttFallbackReconnectTimer);
        mqttFallbackReconnectTimer = null;
    }
}

function scheduleMqttReprovision() {
    if (isShuttingDown || mqttReprovisioning) return;
    if (Date.now() - lastMqttReprovisionAt < 10_000) return;
    mqttReprovisioning = true;
    lastMqttReprovisionAt = Date.now();
    ensureMqttUsers({ syncPasswordOnConflict: true })
        .catch(() => { /* ensureMqttUsers already logs */ })
        .finally(() => {
            mqttReprovisioning = false;
        });
}

function connectMqtt() {
    clearMqttFallbackTimer();
    if (mqttClient) {
        mqttClient.removeAllListeners();
        mqttClient.end(true);
    }
    const client = mqtt.connect(mqttUrl, {
        clientId,
        clean: true,
        connectTimeout: 4000,
        reconnectPeriod: 5000,
        reconnectOnConnackError: true,
        username: process.env.MQTT_USERNAME || undefined,
        password: process.env.MQTT_PASSWORD || undefined,
    });
    mqttClient = client;

    client.on('connect', () => {
        clearMqttFallbackTimer();
        console.log(`[MQTT] Connected to ${mqttUrl}`);
        client.subscribe(subscribeTopic, (err) => {
            if (err) console.error('[MQTT] Subscribe error:', err);
            else console.log(`[MQTT] Subscribed to ${subscribeTopic} (shared=${useSharedSub})`);
        });
    });
    client.on('reconnect', () => {
        clearMqttFallbackTimer();
        console.log('[MQTT] Reconnecting...');
    });
    client.on('error', (err) => {
        console.error('[MQTT] Error:', err.message);
        if (err && (err.code === 4 || err.code === 5 || /Not authorized|Bad username or password/i.test(err.message || ''))) {
            scheduleMqttReprovision();
        }
    });
    client.on('close', () => {
        console.log('[MQTT] Connection closed');
        if (!isShuttingDown && mqttClient === client && !mqttFallbackReconnectTimer) {
            mqttFallbackReconnectTimer = setTimeout(() => {
                mqttFallbackReconnectTimer = null;
                if (!isShuttingDown && mqttClient === client && !client.connected && !client.reconnecting) {
                    console.log('[MQTT] Watchdog rebuilding MQTT client after closed state...');
                    connectMqtt();
                }
            }, 6000);
            if (typeof mqttFallbackReconnectTimer.unref === 'function') {
                mqttFallbackReconnectTimer.unref();
            }
        }
    });
    client.on('message', handleMqttMessage);
    return client;
}

// ── WebSocket 遥测广播：前端经后端取实时(不直连 EMQX，避免暴露 MQTT 凭证) ──
const httpServer = http.createServer(app);
// Node 默认 5 分钟收不完请求体就断开：慢网上传大模型会被误杀 (请求头仍受 60s 限制)
httpServer.requestTimeout = 30 * 60 * 1000;
// 匿名可连：限制单帧大小与订阅数量
const wss = new WebSocketServer({ server: httpServer, path: '/ws/telemetry', maxPayload: 64 * 1024 });
const WS_MAX_SUBSCRIPTIONS = 2000;
const wsBroadcastAll = process.env.WS_BROADCAST_ALL === '1' || process.env.WS_BROADCAST_ALL === 'true';
const assetSubscriptions = new Map(); // assetCode -> Set<ws>

function subscribeWs(ws, assetCodes) {
    if (!Array.isArray(assetCodes)) return;
    ws.codes ||= new Set();
    for (const code of assetCodes) {
        if (!code || ws.codes.size >= WS_MAX_SUBSCRIPTIONS) continue;
        const c = String(code);
        if (!assetSubscriptions.has(c)) assetSubscriptions.set(c, new Set());
        assetSubscriptions.get(c).add(ws);
        ws.codes.add(c);
    }
}
function unsubscribeWs(ws) {
    for (const code of ws.codes || []) {
        const set = assetSubscriptions.get(code);
        set?.delete(ws);
        if (set && !set.size) assetSubscriptions.delete(code);
    }
}
function broadcastTelemetry(obj) {
    const msg = JSON.stringify(obj);
    const deviceId = obj.data?.deviceId;
    if (wsBroadcastAll) {
        for (const c of wss.clients) {
            if (c.readyState === 1) { try { c.send(msg); } catch { /* ignore */ } }
        }
        return;
    }
    // 仅推送给订阅了该设备的客户端
    const subs = deviceId ? assetSubscriptions.get(deviceId) : null;
    if (subs) {
        for (const c of subs) {
            if (c.readyState === 1) { try { c.send(msg); } catch { /* ignore */ } }
        }
    }
}

wss.on('connection', (ws) => {
    // 畸形帧会触发 'error'；不监听则整个进程退出 (任何匿名访客都能触发)
    ws.on('error', (err) => console.warn('[WS] client error:', err.message));
    ws.on('message', (raw) => {
        try {
            const msg = JSON.parse(raw.toString());
            if (msg.action === 'subscribe' && Array.isArray(msg.assetCodes)) {
                subscribeWs(ws, msg.assetCodes);
                ws.send(JSON.stringify({ type: 'subscribed', assetCodes: msg.assetCodes }));
            }
        } catch { /* ignore malformed */ }
    });
    ws.on('close', () => unsubscribeWs(ws));
    ws.send(JSON.stringify({ type: 'connected', broadcastAll: wsBroadcastAll }));
});

async function handleMqttMessage(topic, message) {
    let payload;
    try {
        payload = JSON.parse(message.toString());
    } catch (err) {
        console.warn(`[MQTT] Invalid JSON on ${topic}:`, message.toString());
        return;
    }
    const deviceId = payload.deviceId;
    if (!deviceId) { console.warn('[MQTT] Missing deviceId'); return; }

    // 动态创建/授权设备 MQTT 账号（幂经 Set 去重）
    ensureDeviceMqttUser(deviceId);

    // 解析测点：优先 payload.metrics 对象；兼容顶层平铺数值字段
    const metrics = {};
    const rawValues = {};
    const collect = (key, value, raw) => {
        if (typeof value === 'number' && isFinite(value)) {
            metrics[key] = value;
            if (typeof raw === 'number' && isFinite(raw)) rawValues[key] = raw;
        }
    };
    if (payload.metrics && typeof payload.metrics === 'object') {
        for (const [k, v] of Object.entries(payload.metrics)) collect(k, v, payload.raw?.[k]);
    } else {
        const ignore = new Set(['deviceId', 'timestamp', 'ts', 'raw', 'status']);
        for (const [k, v] of Object.entries(payload)) if (!ignore.has(k)) collect(k, v, payload.raw?.[k]);
    }
    if (Object.keys(metrics).length === 0) return;

    // 实时广播给前端 (低延迟，先于入库)
    const ts = payload.timestamp || payload.ts || new Date().toISOString();
    broadcastTelemetry({ type: 'telemetry', data: { deviceId, metrics, ts } });

    // 园区实时缓存：看到每一条消息 (不受落库节流影响)
    const isPlant = Boolean(plant?.has(deviceId));
    if (isPlant) plant.ingest(deviceId, metrics, ts);
    // 非园区设备：异步确保资产存在并刷新 updated_at（不阻塞摄入主路径）
    else ensureDeviceAssetAsync(deviceId);
    const tsMs = Number.isFinite(Date.parse(ts)) ? Date.parse(ts) : Date.now();

    // 批量缓存遥测与告警判定
    const telemetryRows = [];
    const alarmEvals = [];
    for (const [metricName, metricValue] of Object.entries(metrics)) {
        if (shouldPersist(deviceId, metricName, tsMs)) {
            telemetryRows.push({
                assetCode: deviceId,
                pointCode: null,
                metricName,
                metricValue,
                rawValue: rawValues[metricName] ?? null,
                topic,
                ts,
            });
        }
        alarmEvals.push({ assetCode: deviceId, metricName, metricValue, ts });
    }
    batchIngestor.add(telemetryRows);
    batchIngestor.addAlarmEval(alarmEvals);
}

// 异步确保设备资产存在（与批量摄入解耦）
async function ensureDeviceAssetAsync(assetCode) {
    try {
        await ensureDeviceAsset(null, assetCode);
    } catch (e) {
        console.warn('[MQTT] ensureDeviceAssetAsync error:', e.message);
    }
}

// 兼容旧签名：传入 client 时忽略，实际使用 pool
async function ensureDeviceAsset(client, assetCode) {
    const db = client || pool;
    await db.query(`
        INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, status)
        VALUES ($1, 'site-default', 'asset-unassigned', $2, $2, 'GENERIC', 'DEVICE', 'NORMAL')
        ON CONFLICT (asset_code) DO UPDATE SET updated_at = NOW()
    `, [genId('asset'), assetCode]);
}

// 批量落库前补建缺失资产 (telemetry_data / alarm_events 外键)。已确认存在的编码缓存在内存。
const knownAssets = new Set();
async function ensureAssetsForBatch(client, codes) {
    const missing = codes.filter((c) => !knownAssets.has(c));
    if (!missing.length) return null;
    await client.query(`
        INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, status)
        SELECT 'asset-' || gen_random_uuid(), 'site-default', 'asset-unassigned', c, c, 'GENERIC', 'DEVICE', 'NORMAL'
        FROM unnest($1::text[]) AS c
        ON CONFLICT (asset_code) DO NOTHING
    `, [missing]);
    return () => missing.forEach((c) => knownAssets.add(c));
}
batchIngestor.setAssetEnsurer(ensureAssetsForBatch, () => knownAssets.clear());

// ==========================================================================
// API · 健康检查
// ==========================================================================
app.get('/healthz', wrap(async (req, res) => {
    let db = 'ok';
    try { await q('SELECT 1'); } catch { db = 'error'; }
    const mqttStatus = mqttClient?.connected ? 'ok' : 'disconnected';
    const healthy = db === 'ok' && mqttStatus === 'ok';
    res.status(healthy ? 200 : 503).json({ status: healthy ? 'healthy' : 'unhealthy', db, mqtt: mqttStatus });
}));

// 简易 Prometheus 指标（后续可接 prom-client）
app.get('/metrics', wrap(async (req, res) => {
    if (process.env.NODE_ENV === 'production' && process.env.METRICS_PUBLIC !== '1') {
        const hasForwarded = Boolean(req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip']);
        if (hasForwarded) {
            return res.status(404).json({ error: 'not_found' }); // 对公网不暴露其存在
        }
    }
    const m = batchIngestor.getMetrics();
    let dbOk = 1; let modelFailed = 0; let openAlarms = 0;
    try {
        await q('SELECT 1');
    } catch { dbOk = 0; }
    try {
        const { rows: [mf] } = await q("SELECT COUNT(*)::int AS n FROM model_versions WHERE status = 'FAILED'");
        modelFailed = mf?.n || 0;
    } catch { /* ignore */ }
    try {
        const { rows: [al] } = await q("SELECT COUNT(*)::int AS n FROM alarm_events WHERE status <> 'CLOSED'");
        openAlarms = al?.n || 0;
    } catch { /* ignore */ }
    const mqttStatus = mqttClient?.connected ? 1 : 0;
    const readinessChecks = {
        database: dbOk,
        mqtt: mqttStatus,
        jwt_secret_strong: (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32) ? 1 : 0,
        cors_not_wildcard: (process.env.NODE_ENV !== 'production' || (process.env.CORS_ORIGIN && process.env.CORS_ORIGIN !== '*' && process.env.CORS_ORIGIN !== '<MUST_SET_IN_PROD>')) ? 1 : 0,
        public_demo_off: PUBLIC_DEMO_GETS ? 0 : 1,
        demo_slot_binding_off: process.env.DEMO_PUBLIC_SLOT_BINDING !== '1' ? 1 : 0,
        helmet_csp: process.env.HELMET_CSP === 'strict' ? 1 : 0,
    };
    const readinessLines = Object.entries(readinessChecks)
        .map(([check, value]) => `digital_twin_readiness{check="${check}"} ${value}`);
    const lines = [
        '# HELP ingest_messages_total Total telemetry rows inserted',
        '# TYPE ingest_messages_total counter',
        `ingest_messages_total ${m.inserted}`,
        '# HELP ingest_flushes_total Total batch flushes',
        '# TYPE ingest_flushes_total counter',
        `ingest_flushes_total ${m.flushed}`,
        '# HELP ingest_errors_total Total batch flush errors',
        '# TYPE ingest_errors_total counter',
        `ingest_errors_total ${m.errors}`,
        '# HELP ingest_buffered Current buffered rows waiting flush',
        '# TYPE ingest_buffered gauge',
        `ingest_buffered ${m.buffered}`,
        '# HELP digital_twin_readiness Deployment readiness check (1=ok, 0=fail)',
        '# TYPE digital_twin_readiness gauge',
        ...readinessLines,
        '# HELP model_conversion_failed_total Total failed model conversions',
        '# TYPE model_conversion_failed_total gauge',
        `model_conversion_failed_total ${modelFailed}`,
        '# HELP alarm_events_open_total Total open alarm events',
        '# TYPE alarm_events_open_total gauge',
        `alarm_events_open_total ${openAlarms}`,
    ];
    res.set('Content-Type', 'text/plain');
    res.send(lines.join('\n') + '\n');
}));

// ==========================================================================
// 鉴权守卫：除 /api/auth/login 外，所有 /api/* 需登录；写操作再按角色校验
// (healthz、静态前端、/templates 不在 /api 下，保持公开以便登录前可访问)
// ==========================================================================
app.use('/api', apiGuard);

// ==========================================================================
// API · 园区实时快照 (原始读数；前端用模型的 buildSnapshot 汇总)
// ==========================================================================
app.get('/api/live/snapshot', wrap(async (req, res) => {
    if (!plant) return res.status(503).json({ error: 'plant_model_unavailable' });
    const siteCode = typeof req.query.site === 'string' ? req.query.site : '';
    if (!plant.isSite(siteCode)) return badRequest(res, `site 必须为 ${plant.siteCodes().join(' / ')}`);
    const body = plant.snapshotBody(siteCode);
    res.set('Content-Type', 'application/json; charset=utf-8');
    res.set('Cache-Control', 'no-store');
    res.set('Content-Length', String(body.length));
    res.end(body);
}));

// ==========================================================================
// API · 认证与用户管理
// ==========================================================================
app.post('/api/auth/login', wrap(async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'username and password required' });
    const u = (await q('SELECT * FROM users WHERE username = $1', [username])).rows[0];
    if (!u || u.status !== 'active' || !bcrypt.compareSync(password, u.password_hash)) {
        return res.status(401).json({ error: 'invalid_credentials', message: '用户名或密码错误' });
    }
    await q('UPDATE users SET last_login_at = NOW() WHERE id = $1', [u.id]);
    res.json({ token: signToken(u), user: { username: u.username, role: u.role, displayName: u.display_name, mustChangePassword: u.must_change_password } });
}));

// 自助注册（开放注册）：新用户默认 VIEWER 角色，注册后即可登录。
// 登录弹窗据此决定是否显示「注册」
app.get('/api/auth/options', (req, res) => res.json({ allowRegister: ALLOW_PUBLIC_REGISTER }));

app.post('/api/auth/register', wrap(async (req, res) => {
    if (!ALLOW_PUBLIC_REGISTER) {
        return res.status(403).json({ error: 'registration_disabled', message: '公开演示站已关闭自助注册，请点击游客演示模式或联系管理员' });
    }
    const { username, password, displayName } = req.body || {};
    const err = validateString(username, { required: true, max: 80, pattern: SAFE_CODE_RE, label: 'username' })
        || validateString(displayName, { max: 120, pattern: SAFE_NAME_RE, label: 'displayName' });
    if (err) return badRequest(res, err);
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'weak_password', message: '密码至少 8 位' });
    try {
        const { rows } = await q(`INSERT INTO users (id, username, password_hash, role, display_name, status, must_change_password)
                                  VALUES ($1,$2,$3,'VIEWER',$4,'active',FALSE) RETURNING id, username, role, display_name, status`,
            [genId('user'), username, bcrypt.hashSync(password, 10), displayName || null]);
        res.status(201).json({ user: { username: rows[0].username, role: rows[0].role, displayName: rows[0].display_name } });
    } catch (e) {
        if (e.code === '23505') return res.status(409).json({ error: 'username_exists', message: '用户名已存在' });
        throw e;
    }
}));

app.get('/api/auth/me', wrap(async (req, res) => {
    res.json({ username: req.user.username, role: req.user.role, name: req.user.name });
}));

// 修改自己的密码 (任意登录用户)
app.post('/api/auth/change-password', wrap(async (req, res) => {
    const { oldPassword, newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 8) return res.status(400).json({ error: 'weak_password', message: '新密码至少 8 位' });
    const u = (await q('SELECT * FROM users WHERE id = $1', [req.user.sub])).rows[0];
    if (!u || !bcrypt.compareSync(oldPassword || '', u.password_hash)) return res.status(401).json({ error: 'invalid_old_password' });
    await q('UPDATE users SET password_hash = $1, must_change_password = FALSE, updated_at = NOW() WHERE id = $2', [bcrypt.hashSync(newPassword, 10), u.id]);
    res.json({ ok: true });
}));

// 用户管理 (仅 SUPER_ADMIN，由 WRITE_RULES 对 /users 全方法守卫)
app.get('/api/users', wrap(async (req, res) => {
    const { rows } = await q('SELECT id, username, role, display_name, status, must_change_password, last_login_at, created_at FROM users ORDER BY created_at');
    res.json({ items: rows });
}));
app.post('/api/users', wrap(async (req, res) => {
    const { username, password, role, displayName } = req.body || {};
    const err = validateString(username, { required: true, max: 80, pattern: SAFE_CODE_RE, label: 'username' })
        || validateString(displayName, { max: 120, pattern: SAFE_NAME_RE, label: 'displayName' });
    if (err) return badRequest(res, err);
    if (!password || !role) return res.status(400).json({ error: 'username, password, role required' });
    if (!ROLES.includes(role)) return res.status(400).json({ error: 'invalid_role' });
    if (String(password).length < 8) return res.status(400).json({ error: 'weak_password', message: '密码至少 8 位' });
    try {
        const { rows } = await q(`INSERT INTO users (id, username, password_hash, role, display_name)
                                  VALUES ($1,$2,$3,$4,$5) RETURNING id, username, role, display_name, status`,
            [genId('user'), username, bcrypt.hashSync(password, 10), role, displayName || null]);
        res.status(201).json(rows[0]);
    } catch (e) {
        if (e.code === '23505') return res.status(409).json({ error: 'username_exists' });
        throw e;
    }
}));
app.patch('/api/users/:id', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' })
        || validateString(b.displayName, { max: 120, pattern: SAFE_NAME_RE, label: 'displayName' });
    if (err) return badRequest(res, err);
    const fields = []; const params = [];
    const set = (col, val) => { params.push(val); fields.push(`${col}=$${params.length}`); };
    if (b.role) { if (!ROLES.includes(b.role)) return res.status(400).json({ error: 'invalid_role' }); set('role', b.role); }
    if (b.displayName !== undefined) set('display_name', b.displayName);
    if (b.status) { if (!['active', 'disabled'].includes(b.status)) return res.status(400).json({ error: 'invalid_status' }); set('status', b.status); }
    if (b.password) { if (String(b.password).length < 8) return res.status(400).json({ error: 'weak_password' }); set('password_hash', bcrypt.hashSync(b.password, 10)); set('must_change_password', true); }
    if (!fields.length) return res.status(400).json({ error: 'nothing_to_update' });
    params.push(req.params.id);
    const { rows } = await q(`UPDATE users SET ${fields.join(', ')}, updated_at=NOW() WHERE id=$${params.length} RETURNING id, username, role, display_name, status`, params);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(rows[0]);
}));

// ==========================================================================
// API · 生产基地
// ==========================================================================
app.get('/api/sites', wrap(async (req, res) => {
    const { rows } = await q('SELECT * FROM sites ORDER BY site_code');
    res.json({ items: rows });
}));

// ==========================================================================
// API · 边缘网关
// ==========================================================================
app.get('/api/edge-gateways', wrap(async (req, res) => {
    const { siteId, status } = req.query;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (siteId) add('g.site_id', siteId);
    if (status) add('g.status', status);
    let baseSql = 'SELECT g.*, s.site_code FROM edge_gateways g JOIN sites s ON s.id = g.site_id';
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const { limit, offset } = getPagination(req, { defaultLimit: 100, maxLimit: 1000 });
    const sql = `${baseSql} ORDER BY g.gateway_code LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([
        countTotal(baseSql, params),
        q(sql, [...params, limit, offset]),
    ]);
    res.json({ items: rows, total, limit, offset });
}));

app.post('/api/edge-gateways', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.gatewayCode, { required: true, max: 120, pattern: SAFE_CODE_RE, label: 'gatewayCode' })
        || validateString(b.name, { required: true, max: 200, pattern: SAFE_NAME_RE, label: 'name' })
        || validateString(b.siteId, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'siteId' })
        || validateString(b.location, { max: 500, label: 'location' })
        || validateString(b.status, { max: 40, pattern: SAFE_CODE_RE, label: 'status' });
    if (err) return badRequest(res, err);
    const site = (await q('SELECT id FROM sites WHERE id = $1', [b.siteId])).rows[0];
    if (!site) return res.status(404).json({ error: 'site_not_found', siteId: b.siteId });
    try {
        const { rows } = await q(`
            INSERT INTO edge_gateways (id, site_id, gateway_code, name, location, status, metadata)
            VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *
        `, [genId('gw'), site.id, b.gatewayCode, b.name, b.location || null, b.status || 'unknown', JSON.stringify(b.metadata || {})]);
        await q(`INSERT INTO audit_log (entity_type, entity_id, action, actor, detail) VALUES ('edge_gateway', $1, 'CREATE', $2, $3)`,
            [rows[0].id, req.user?.username || req.user?.sub || null, JSON.stringify({ gatewayCode: b.gatewayCode, siteId: b.siteId })]);
        res.status(201).json(rows[0]);
    } catch (e) {
        if (e.code === '23505') return res.status(409).json({ error: 'gateway_code_exists' });
        throw e;
    }
}));

app.patch('/api/edge-gateways/:id', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' })
        || validateString(b.name, { max: 200, pattern: SAFE_NAME_RE, label: 'name' })
        || validateString(b.location, { max: 500, label: 'location' })
        || validateString(b.status, { max: 40, pattern: SAFE_CODE_RE, label: 'status' });
    if (err) return badRequest(res, err);
    const fields = []; const params = [];
    const set = (col, val) => { params.push(val); fields.push(`${col}=$${params.length}`); };
    if (b.name !== undefined) set('name', b.name);
    if (b.location !== undefined) set('location', b.location || null);
    if (b.status !== undefined) set('status', b.status || 'unknown');
    if (b.lastSeenAt !== undefined) set('last_seen_at', b.lastSeenAt ? new Date(b.lastSeenAt).toISOString() : null);
    if (b.metadata !== undefined) set('metadata', JSON.stringify(b.metadata || {}));
    if (!fields.length) return res.status(400).json({ error: 'nothing_to_update' });
    params.push(req.params.id);
    const { rows } = await q(`UPDATE edge_gateways SET ${fields.join(', ')}, updated_at=NOW() WHERE id=$${params.length} RETURNING *`, params);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    await q(`INSERT INTO audit_log (entity_type, entity_id, action, actor, detail) VALUES ('edge_gateway', $1, 'UPDATE', $2, $3)`,
        [rows[0].id, req.user?.username || req.user?.sub || null, JSON.stringify({ gatewayCode: rows[0].gateway_code })]);
    res.json(rows[0]);
}));

app.delete('/api/edge-gateways/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q('DELETE FROM edge_gateways WHERE id = $1 RETURNING id, gateway_code', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    await q(`INSERT INTO audit_log (entity_type, entity_id, action, actor, detail) VALUES ('edge_gateway', $1, 'DELETE', $2, $3)`,
        [rows[0].id, req.user?.username || req.user?.sub || null, JSON.stringify({ gatewayCode: rows[0].gateway_code })]);
    res.json({ ok: true, deleted: rows[0] });
}));

// 基地经纬度 (地图标记用，公开)
app.get('/api/sites/geo', wrap(async (req, res) => {
    const { rows } = await q(`SELECT site_code, name, region, address, lat, lon,
                                     metadata->>'sceneKey' AS "sceneKey",
                                     metadata->>'overviewRef' AS "overviewRef",
                                     metadata->>'keywords' AS keywords
                              FROM sites WHERE lat IS NOT NULL ORDER BY site_code`);
    res.json({ items: rows });
}));

// 地理编码代理 → Nominatim(OpenStreetMap, 免费无 key)。服务端代理避免浏览器 CORS/限流。
function buildSiteOverviewFallback(site, counts = {}) {
    const seed = String(site?.site_code || 'SITE').split('').reduce((n, c) => n + c.charCodeAt(0), 0);
    const buildings = Number(counts.buildings || 1);
    const deviceCount = Number(counts.deviceCount || 200);
    const electricMWh = Math.round((deviceCount * 11.8 + buildings * 420 + seed) / 10);
    const gasKm3 = Math.round((deviceCount * 1.6 + buildings * 90 + seed) / 10);
    const heatGJ = Math.round((deviceCount * 2.2 + buildings * 130 + seed) / 10);
    const coldGJ = Math.round((deviceCount * 2.8 + buildings * 160 + seed) / 10);
    return {
        electricMWh,
        gasKm3,
        heatGJ,
        coldGJ,
        carbonTCO2e: Math.round((electricMWh * 0.57 + gasKm3 * 0.21) / 10),
        updatedAt: new Date().toISOString(),
        source: 'api-fallback',
    };
}

// 站点概览内存缓存（5 分钟）：概览非实时数据，缓存可避免遥测数据量大时反复全表聚合拖慢接口。
const siteOverviewCache = new Map();
const SITE_OVERVIEW_CACHE_TTL = 5 * 60 * 1000;
const ENERGY_METRIC_PATTERN = 'kwh|mwh|energy|_gj|nm3|consumption|耗|电量|能耗';

app.get('/api/site-overview/:siteCode', wrap(async (req, res) => {
    const siteCode = String(req.params.siteCode || '').trim();
    // 园区模型站点：与实时快照同源，不查时序表
    if (demoPlant()?.isSite(siteCode)) return res.json(plant.overview(siteCode));
    const cached = siteOverviewCache.get(siteCode);
    if (cached && (Date.now() - cached.ts) < SITE_OVERVIEW_CACHE_TTL) {
        return res.json(cached.data);
    }
    const site = (await q('SELECT * FROM sites WHERE site_code = $1', [siteCode])).rows[0];
    if (!site) {
        // 未知站点（前端 demo 目录与数据库可能不一致）：返回演示概览而非 404，避免控制台刷屏与反复请求。
        return res.json({
            siteCode,
            name: siteCode,
            region: '—',
            address: '',
            state: 'normal', stateText: '正常',
            alarms: 0, criticalAlarms: 0,
            utilization: 86,
            tag: '演示基地',
            buildings: 1, deviceCount: 200, assetCount: 0,
            yearlyEnergy: buildSiteOverviewFallback({ site_code: siteCode }, { buildings: 1, deviceCount: 200 }),
            source: 'demo-fallback',
        });
    }

    const counts = (await q(`
        SELECT
            COUNT(*)::int AS "assetCount",
            COUNT(*) FILTER (WHERE level_code IN ('AREA','BUILDING','WORKSHOP'))::int AS "buildings",
            COUNT(*) FILTER (WHERE level_code IN ('DEVICE','COMPONENT') OR asset_type ILIKE '%DEVICE%')::int AS "deviceCount",
            AVG(COALESCE(health_score, 100))::float AS "avgHealth"
        FROM assets
        WHERE site_id = $1
    `, [site.id])).rows[0] || {};

    const alarms = (await q(`
        SELECT COUNT(*)::int AS open,
               COUNT(*) FILTER (WHERE ae.level IN ('ALARM','CRITICAL'))::int AS critical
        FROM alarm_events ae
        JOIN assets a ON a.asset_code = ae.asset_code
        WHERE a.site_id = $1 AND ae.status <> 'CLOSED'
    `, [site.id])).rows[0] || { open: 0, critical: 0 };

    const telemetry = (await q(`
        SELECT LOWER(td.metric_name) AS metric_name, SUM(td.metric_value) AS total
        FROM telemetry_data td
        JOIN assets a ON a.asset_code = td.asset_code
        WHERE a.site_id = $1 AND td.ts >= NOW() - INTERVAL '365 days'
          AND td.metric_name ~* $2   -- 只累加电量/热量类指标，功率采样不能当能量求和
        GROUP BY LOWER(td.metric_name)
    `, [site.id, ENERGY_METRIC_PATTERN])).rows;

    const yearly = buildSiteOverviewFallback(site, counts);
    if (telemetry.length) {
        yearly.electricMWh = 0; yearly.gasKm3 = 0; yearly.heatGJ = 0; yearly.coldGJ = 0;
        const add = (key, value) => { yearly[key] = Number((Number(yearly[key] || 0) + Number(value || 0)).toFixed(2)); };
        for (const row of telemetry) {
            const name = String(row.metric_name || '').toLowerCase();
            const value = Number(row.total || 0);
            if (/gas|nm3|燃气/.test(name)) add('gasKm3', value / 1000);
            else if (/heat|thermal|gj|热/.test(name)) add('heatGJ', value);
            else if (/cold|chill|cool|冷/.test(name)) add('coldGJ', value);
            else if (/kwh|mwh|energy|electric|电/.test(name)) add('electricMWh', /mwh/.test(name) ? value : value / 1000);
        }
        yearly.carbonTCO2e = Number((yearly.electricMWh * 0.57 + yearly.gasKm3 * 0.21).toFixed(2));
        yearly.source = 'telemetry_data';
    }

    const utilization = Math.max(0, Math.min(100, Math.round(Number(counts.avgHealth || 86))));
    const state = Number(alarms.critical || 0) > 0 ? 'warn' : (site.status === 'offline' ? 'offline' : 'normal');
    const data = {
        siteCode: site.site_code,
        name: site.name,
        region: site.region,
        address: site.address,
        state,
        stateText: state === 'warn' ? '预警' : state === 'offline' ? '离线' : '正常',
        alarms: Number(alarms.open || 0),
        criticalAlarms: Number(alarms.critical || 0),
        utilization,
        tag: site.metadata?.tag || site.metadata?.overviewRef || site.region || '基地',
        buildings: Number(counts.buildings || 0),
        deviceCount: Number(counts.deviceCount || 0),
        assetCount: Number(counts.assetCount || 0),
        yearlyEnergy: yearly,
    };
    siteOverviewCache.set(siteCode, { data, ts: Date.now() });
    res.json(data);
}));

function normalizeSearchTerm(v) {
    return String(v || '').trim().toLowerCase();
}

function siteMatches(site, term) {
    if (!term) return false;
    const hay = [site.site_code, site.name, site.region, site.address, ...(site.keywords || [])]
        .filter(Boolean).map((x) => String(x).toLowerCase());
    return hay.some((x) => x.includes(term) || term.includes(x));
}

app.get('/api/site-search', wrap(async (req, res) => {
    const term = normalizeSearchTerm(req.query.q);
    if (!term) return res.json({ items: [] });

    const { rows } = await q(`
        SELECT site_code, name, region, address, lat, lon,
               metadata->>'sceneKey' AS "sceneKey",
               metadata->>'overviewRef' AS "overviewRef",
               metadata->>'keywords' AS keywords
        FROM sites
        WHERE lat IS NOT NULL
          AND (
            LOWER(site_code) LIKE $1
            OR LOWER(COALESCE(name, '')) LIKE $1
            OR LOWER(COALESCE(region, '')) LIKE $1
            OR LOWER(COALESCE(address, '')) LIKE $1
          )
        ORDER BY site_code
        LIMIT 10
    `, [`%${term}%`]);

    const byCode = new Map();
    for (const s of (demoPlant()?.siteCandidates() || []).filter((s) => siteMatches(s, term))) byCode.set(s.site_code, s);
    for (const s of rows) byCode.set(s.site_code, { ...byCode.get(s.site_code), ...s });

    const items = [...byCode.values()].map((s) => ({
        siteCode: s.site_code,
        name: s.name,
        region: s.region,
        address: s.address,
        lat: Number(s.lat),
        lon: Number(s.lon),
        sceneKey: s.sceneKey || s.site_code,
        overviewRef: s.overviewRef || null,
        keywords: s.keywords || null,
        kind: 'site',
        label: `${s.name} · ${s.region || ''} ${s.address || ''}`.trim(),
    }));
    res.json({ items });
}));

app.get('/api/geocode', wrap(async (req, res) => {
    const term = String(req.query.q || '').trim();
    if (!term) return res.json({ items: [] });
    try {
        const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=zh&q=${encodeURIComponent(term)}`;
        const r = await fetch(url, { headers: { 'User-Agent': 'digital-twin-demo/1.0' } });
        const data = await r.json();
        res.json({ items: (Array.isArray(data) ? data : []).map((d) => ({ name: d.display_name, lat: Number(d.lat), lon: Number(d.lon) })) });
    } catch (e) {
        res.json({ items: [], error: e.message });
    }
}));

// ==========================================================================
// API · 资产树
// ==========================================================================
app.get('/api/assets', wrap(async (req, res) => {
    const { siteId, parentId, level, type, q: kw } = req.query;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (siteId) add('site_id', siteId);
    if (parentId) add('parent_id', parentId);
    if (level) add('level_code', level);
    if (type) add('asset_type', type);
    if (kw) { params.push(`%${kw}%`); where.push(`(name ILIKE $${params.length} OR asset_code ILIKE $${params.length})`); }
    let baseSql = 'SELECT * FROM assets';
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const { limit, offset } = getPagination(req, { defaultLimit: 200, maxLimit: 2000 });
    const sql = `${baseSql} ORDER BY level_code, asset_code LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([
        countTotal(baseSql, params),
        q(sql, [...params, limit, offset]),
    ]);
    res.json({ items: rows, total, limit, offset });
}));

// 资产树 (嵌套)；可按 siteId 过滤
app.get('/api/assets/tree', wrap(async (req, res) => {
    const { siteId } = req.query;
    const params = [];
    let sql = 'SELECT * FROM assets';
    if (siteId) { params.push(siteId); sql += ' WHERE site_id = $1'; }
    sql += ' ORDER BY level_code, asset_code';
    const { rows } = await q(sql, params);
    const byId = new Map(rows.map((r) => [r.id, { ...r, children: [] }]));
    const roots = [];
    for (const node of byId.values()) {
        if (node.parent_id && byId.has(node.parent_id)) byId.get(node.parent_id).children.push(node);
        else roots.push(node);
    }
    res.json({ items: roots });
}));

// 资产详情：基础信息 + 测点 + 最新值 + 未关闭告警
app.get('/api/assets/:assetCode', wrap(async (req, res) => {
    const { assetCode } = req.params;
    const asset = (await q('SELECT * FROM assets WHERE asset_code = $1', [assetCode])).rows[0];
    if (!asset) return res.status(404).json({ error: 'not_found' });
    const points = (await q('SELECT * FROM telemetry_points WHERE asset_id = $1 ORDER BY point_code', [asset.id])).rows;
    const latest = (await q(`
        SELECT DISTINCT ON (metric_name) metric_name, metric_value, raw_value, ts
        FROM telemetry_data WHERE asset_code = $1 ORDER BY metric_name, ts DESC
    `, [assetCode])).rows;
    const alarms = (await q(`SELECT * FROM alarm_events WHERE asset_code = $1 AND status <> 'CLOSED' ORDER BY occurred_at DESC`, [assetCode])).rows;
    res.json({ asset, points, latest, openAlarms: alarms });
}));

// 新建单个资产
app.post('/api/assets', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.assetCode, { required: true, max: 120, pattern: SAFE_CODE_RE, label: 'assetCode' })
        || validateString(b.name, { required: true, max: 200, pattern: SAFE_NAME_RE, label: 'name' })
        || validateString(b.siteId, { max: 80, pattern: SAFE_ID_RE, label: 'siteId' })
        || validateString(b.parentCode, { max: 120, pattern: SAFE_CODE_RE, label: 'parentCode' })
        || validateString(b.assetType, { max: 80, pattern: SAFE_CODE_RE, label: 'assetType' })
        || validateString(b.levelCode, { max: 40, pattern: SAFE_CODE_RE, label: 'levelCode' })
        || validateString(b.location, { max: 500, label: 'location' })
        || validateString(b.modelRef, { max: 500, label: 'modelRef' })
        || validateString(b.status, { max: 40, pattern: SAFE_CODE_RE, label: 'status' });
    if (err) return badRequest(res, err);
    const siteId = b.siteId || 'site-default';
    let parentId = b.parentId || null;
    if (!parentId && b.parentCode) {
        parentId = (await q('SELECT id FROM assets WHERE asset_code = $1', [b.parentCode])).rows[0]?.id || null;
    }
    const id = b.id || genId('asset');
    const { rows } = await q(`
        INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, industry_tags, model_ref, location, status, parameters)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (asset_code) DO UPDATE SET
            name=EXCLUDED.name, asset_type=EXCLUDED.asset_type, level_code=EXCLUDED.level_code,
            parent_id=EXCLUDED.parent_id, location=EXCLUDED.location, model_ref=EXCLUDED.model_ref, updated_at=NOW()
        RETURNING *
    `, [id, siteId, parentId, b.assetCode, b.name, b.assetType || 'GENERIC', b.levelCode || 'DEVICE',
        b.industryTags || null, b.modelRef || null, b.location || null, b.status || 'NORMAL',
        JSON.stringify(b.parameters || {})]);
    res.status(201).json(rows[0]);
}));

// 删除资产（级联删除子资产、测点、遥测、告警、工单、专题绑定由 FK 处理）
app.delete('/api/assets/:assetCode', wrap(async (req, res) => {
    const assetCode = req.params.assetCode;
    const err = validateString(assetCode, { required: true, max: 120, pattern: SAFE_CODE_RE, label: 'assetCode' });
    if (err) return badRequest(res, err);
    const { rows } = await q('DELETE FROM assets WHERE asset_code = $1 RETURNING id, asset_code, name', [assetCode]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    await q(`INSERT INTO audit_log (entity_type, entity_id, action, actor, detail) VALUES ('asset', $1, 'DELETE', $2, $3)`,
        [rows[0].id, req.user?.username || req.user?.sub || null, JSON.stringify({ assetCode, name: rows[0].name })]);
    knownAssets.clear(); // 子节点会级联删除
    await refreshThresholdCache();
    res.json({ ok: true, deleted: rows[0] });
}));

// ==========================================================================
// API · 测点
// ==========================================================================
app.patch('/api/assets/:assetCode/slot-binding', wrap(async (req, res) => {
    const assetCode = req.params.assetCode;
    const b = req.body || {};
    const err = validateString(assetCode, { required: true, max: 120, pattern: SAFE_CODE_RE, label: 'assetCode' })
        || validateString(b.slotRef || b.modelRef, { required: true, max: 500, label: 'slotRef' });
    if (err) return badRequest(res, err);
    const slotRef = String(b.slotRef || b.modelRef || '').trim();
    const asset = (await q('SELECT parameters FROM assets WHERE asset_code = $1', [assetCode])).rows[0];
    if (!asset) return res.status(404).json({ error: 'not_found' });
    const parameters = {
        ...(asset.parameters || {}),
        slotBinding: {
            slotRef,
            modelRef: b.modelRef || slotRef,
            confirmedBy: b.confirmedBy || 'frontend-review',
            confirmedAt: new Date().toISOString(),
        },
    };
    const { rows } = await q(`
        UPDATE assets SET model_ref=$1, parameters=$2, updated_at=NOW()
        WHERE asset_code=$3 RETURNING *
    `, [b.modelRef || slotRef, JSON.stringify(parameters), assetCode]);
    res.json(rows[0]);
}));

app.get('/api/supplier-packages', wrap(async (req, res) => {
    const { limit, offset } = getPagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [total, { rows }] = await Promise.all([
        q('SELECT COUNT(*)::int AS n FROM supplier_packages').then(r => r.rows[0].n),
        q(`
            SELECT * FROM supplier_packages
            ORDER BY created_at DESC
            LIMIT $1 OFFSET $2
        `, [limit, offset]),
    ]);
    res.json({ items: rows, total, limit, offset });
}));

app.post('/api/supplier-packages', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.vendorName, { required: true, max: 120, pattern: SAFE_NAME_RE, label: 'vendorName' })
        || validateString(b.systemType, { required: true, max: 80, pattern: SAFE_CODE_RE, label: 'systemType' })
        || validateString(b.reference, { required: true, max: 500, label: 'reference' })
        || validateString(b.siteCode, { max: 80, pattern: SAFE_CODE_RE, label: 'siteCode' })
        || validateString(b.scope, { max: 500, label: 'scope' });
    if (err) return badRequest(res, err);
    const vendorName = String(b.vendorName || '').trim();
    const systemType = String(b.systemType || '').trim();
    const reference = String(b.reference || '').trim();
    const { rows } = await q(`
        INSERT INTO supplier_packages
            (id, site_code, vendor_name, system_type, reference, scope, submitted_by, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        RETURNING *
    `, [
        genId('supplier'),
        b.siteCode || null,
        vendorName,
        systemType,
        reference,
        b.scope || null,
        req.user?.username || req.user?.sub || null,
        JSON.stringify(b.metadata || {}),
    ]);
    await q(`
        INSERT INTO audit_log (entity_type, entity_id, action, actor, detail)
        VALUES ('supplier_package', $1, 'SUBMIT', $2, $3)
    `, [rows[0].id, req.user?.username || req.user?.sub || null, JSON.stringify({ vendorName, systemType, siteCode: b.siteCode || null })]);
    res.status(201).json({ package: rows[0] });
}));

app.patch('/api/supplier-packages/:id/status', wrap(async (req, res) => {
    const status = String(req.body?.status || '').trim().toUpperCase();
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' })
        || validateString(req.body?.reviewNote, { max: 2000, label: 'reviewNote' });
    if (err) return badRequest(res, err);
    if (!['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'ITERATING_LEGACY'].includes(status)) {
        return res.status(400).json({ error: 'invalid_status' });
    }
    const { rows } = await q(`
        UPDATE supplier_packages
        SET status=$1, review_note=$2, updated_at=NOW()
        WHERE id=$3
        RETURNING *
    `, [status, req.body?.reviewNote || null, req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    if (status === 'APPROVED') {
        const fileFormat = String(rows[0].reference || '').split('?')[0].split('.').pop()?.toLowerCase() || null;
        await q(`
            INSERT INTO model_versions
                (id, supplier_package_id, asset_code, slot_ref, model_ref, file_uri, file_format, version_label, metadata)
            VALUES ($1,$2,NULLIF($3,''),NULLIF($4,''),$5,$6,$7,$8,$9)
            ON CONFLICT DO NOTHING
        `, [
            genId('model'),
            rows[0].id,
            rows[0].scope || '',
            rows[0].scope || '',
            rows[0].reference,
            rows[0].reference,
            fileFormat,
            `approved-${new Date().toISOString().slice(0, 10)}`,
            JSON.stringify({ vendorName: rows[0].vendor_name, systemType: rows[0].system_type }),
        ]);
    }
    await q(`
        INSERT INTO audit_log (entity_type, entity_id, action, actor, detail)
        VALUES ('supplier_package', $1, $2, $3, $4)
    `, [req.params.id, status, req.user?.username || req.user?.sub || null, JSON.stringify({ reviewNote: req.body?.reviewNote || null })]);
    res.json({ package: rows[0] });
}));

app.get('/api/model-versions', wrap(async (req, res) => {
    const where = [];
    const params = [];
    if (req.query.assetCode) {
        params.push(req.query.assetCode);
        where.push(`mv.asset_code = $${params.length}`);
    }
    if (req.query.supplierPackageId) {
        params.push(req.query.supplierPackageId);
        where.push(`mv.supplier_package_id = $${params.length}`);
    }
    if (req.query.status) {
        params.push(req.query.status);
        where.push(`mv.status = $${params.length}`);
    }
    let baseSql = `
        SELECT mv.*, sp.vendor_name, sp.system_type
        FROM model_versions mv
        LEFT JOIN supplier_packages sp ON sp.id = mv.supplier_package_id
    `;
    if (where.length) baseSql += ` WHERE ${where.join(' AND ')}`;
    const { limit, offset } = getPagination(req, { defaultLimit: 100, maxLimit: 500 });
    const sql = `${baseSql} ORDER BY mv.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([
        countTotal(baseSql, params),
        q(sql, [...params, limit, offset]),
    ]);
    res.json({ items: rows.map((r) => ({ ...r, file_available: modelFileAvailable(r.file_uri || r.model_ref) })), total, limit, offset });
}));

// 运行时模型转换已移除（详见 MODEL_UPLOAD_SOP.md）：IFC/STEP/FBX 等须离线转 GLB 后上传。
// 原 retry-conversion 端点随转换 worker 一并废弃，此处仅保留变更说明。

// 仅接受 Web 原生可渲染的 glTF 容器格式。IFC/STEP/FBX/OBJ/ZIP 等须由供应商
// 在交付管线离线转换为 GLB 后上传（见 MODEL_UPLOAD_SOP.md）；运行时不再自动转换。
const DIRECT_MODEL_FORMATS = new Set(['glb', 'gltf']);
const ALLOWED_MODEL_FORMATS = new Set([...DIRECT_MODEL_FORMATS]);
const MODEL_UPLOAD_LIMIT = Number(process.env.MODEL_UPLOAD_LIMIT || 209715200);

function cleanPathPart(value, fallback = 'unknown') {
    const s = String(value || '').trim()
        .replace(/[\\/:*?"<>|]+/g, '-')
        .replace(/\s+/g, '-')
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
    return s || fallback;
}

function uploadStoragePath({ siteCode, assetCode, uploadId, filename }) {
    const targetDir = path.resolve(
        modelUploadRoot,
        cleanPathPart(siteCode, 'site'),
        cleanPathPart(assetCode, 'asset'),
        cleanPathPart(uploadId, 'upload'),
    );
    if (!targetDir.startsWith(modelUploadRoot)) throw new Error('invalid upload path');
    const targetFile = path.resolve(targetDir, cleanPathPart(filename, 'model.bin'));
    if (!targetFile.startsWith(targetDir)) throw new Error('invalid upload filename');
    const relativePath = path.relative(modelUploadRoot, targetFile);
    return { targetDir, targetFile, relativePath };
}

// Multer 流式上传：大模型文件不进入内存，直接写入磁盘临时文件
const modelUploadMulter = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => {
            const tmp = path.join(modelUploadRoot, '.tmp');
            fs.mkdirSync(tmp, { recursive: true });
            cb(null, tmp);
        },
        filename: (req, file, cb) => {
            cb(null, `${genId('tmp')}-${cleanPathPart(file.originalname, 'model')}`);
        },
    }),
    limits: { fileSize: MODEL_UPLOAD_LIMIT },
    fileFilter: (req, file, cb) => {
        const ext = (file.originalname.split('.').pop() || '').toLowerCase();
        if (ALLOWED_MODEL_FORMATS.has(ext)) cb(null, true);
        else cb(new Error(`unsupported_model_format: ${ext}`));
    },
}).single('file');

function handleModelUpload(req, res) {
    return new Promise((resolve, reject) => {
        modelUploadMulter(req, res, (err) => {
            if (err) {
                if (err.code === 'LIMIT_FILE_SIZE') return reject({ status: 413, code: 'file_too_large', message: `文件超过上限 ${Math.floor(MODEL_UPLOAD_LIMIT / 1048576)} MB，请让设计院压缩后重新导出` });
                if (err.message?.startsWith('unsupported_model_format')) return reject({ status: 415, code: 'unsupported_model_format', message: '只支持 .glb 文件（.gltf 需内嵌全部数据）；IFC/Revit/FBX 请先由设计院导出为 .glb' });
                return reject({ status: 400, code: 'upload_failed', message: err.message });
            }
            resolve();
        });
    });
}

// 把资产指向某个模型 (modelRef=null 表示撤下)；保留 slotBinding 里已有的场景槽位
const bindAssetModel = (db, { assetCode, modelRef, versionId = null }) => db.query(`
    UPDATE assets
    SET model_ref = $1,
        parameters = parameters || jsonb_build_object('slotBinding',
            jsonb_build_object('slotRef', asset_code) || COALESCE(parameters->'slotBinding', '{}'::jsonb) || $2::jsonb),
        updated_at = NOW()
    WHERE asset_code = $3
`, [modelRef, JSON.stringify({ modelRef, modelVersionId: versionId }), assetCode]);

async function inTransaction(fn) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

// 上传并替换：检查全部通过、文件落盘后，才在一个事务里登记版本 + 切换绑定。
// 任何一步失败，资产仍指向原来的模型。
app.post('/api/model-uploads', wrap(async (req, res) => {
    try {
        await handleModelUpload(req, res);
    } catch (err) {
        return res.status(err.status || 400).json({ error: err.code || 'upload_failed', message: err.message });
    }
    const uploaded = req.file;
    if (!uploaded) return res.status(400).json({ error: 'file_required', message: '没有收到文件' });
    const discard = (file) => fs.promises.unlink(file).catch(() => {});
    let savedFile = null;
    try {
        const field = (name, header) => String(req.body?.[name] || req.query[name] || req.headers[header] || '').trim().slice(0, 200);
        const originalName = decodeFilename(uploaded.originalname);
        const fileFormat = (originalName.split('.').pop() || '').toLowerCase();
        const assetCode = field('assetCode', 'x-asset-code');
        let siteCode = field('siteCode', 'x-site-code') || 'SITE-EAST-01';
        if (assetCode) {
            const asset = (await q('SELECT s.site_code FROM assets a JOIN sites s ON s.id = a.site_id WHERE a.asset_code = $1', [assetCode])).rows[0];
            if (!asset) {
                await discard(uploaded.path);
                return res.status(404).json({ error: 'asset_not_found', message: `没有编码为 ${assetCode} 的站房或设备` });
            }
            siteCode = asset.site_code;
        }
        const check = await inspectModelFile(uploaded.path, fileFormat);
        if (!check.ok) {
            await discard(uploaded.path);
            return res.status(415).json({ error: check.code, message: check.message });
        }

        const checksum = await sha256File(uploaded.path);
        const uploadId = genId('upload');
        // 落盘名固定为 model.<ext>：原始文件名可能是中文或含项目名称，不进公开 URL，只记在版本信息里
        const { relativePath, targetFile } = uploadStoragePath({ siteCode, assetCode: assetCode || 'unbound', uploadId, filename: `model.${fileFormat}` });
        const saved = await saveUploadedModel({
            uploadRoot: modelUploadRoot, relativePath, localFilePath: uploaded.path, contentType: 'model/gltf-binary',
        });
        if (saved.storage === 'local') savedFile = targetFile;
        const actor = req.user?.username || req.user?.sub || null;
        const metadata = {
            source: 'model-upload-api', originalName, uploadId, siteCode, uploadedBy: actor,
            vendorName: field('vendorName', 'x-vendor-name') || null,
            modelType: field('modelType', 'x-model-type') || null,
            versionNote: field('versionNote', 'x-version-note') || null,
        };
        const version = await inTransaction(async (db) => {
            // status 'CONVERTED' 为历史名称，语义 = 可直接引用
            const row = (await db.query(`
                INSERT INTO model_versions
                    (id, asset_code, slot_ref, model_ref, file_uri, file_format, file_size_bytes, checksum_sha256, version_label, status, metadata)
                VALUES ($1, NULLIF($2,''), NULLIF($2,''), $3, $3, $4, $5, $6, $7, 'CONVERTED', $8)
                RETURNING *
            `, [genId('model'), assetCode, saved.uri, fileFormat, uploaded.size, checksum,
                `ready-${new Date().toISOString().slice(0, 10)}`, JSON.stringify(metadata)])).rows[0];
            if (assetCode) await bindAssetModel(db, { assetCode, modelRef: saved.uri, versionId: row.id });
            await db.query(`INSERT INTO audit_log (entity_type, entity_id, action, actor, detail) VALUES ('model_version', $1, 'UPLOAD', $2, $3)`,
                [row.id, actor, JSON.stringify({ fileUri: saved.uri, assetCode, siteCode })]);
            return row;
        });
        res.status(201).json({ modelVersion: { ...version, file_available: modelFileAvailable(saved.uri) } });
    } catch (err) {
        await discard(uploaded.path);
        if (savedFile) await discard(savedFile);
        throw err;
    }
}));

// 站房模型管理 (仅管理员)：每个能源站房的当前模型与可恢复的历史版本
const STATION_ASSET_TYPES = ['ELECTRICAL_STATION', 'THERMAL_STATION', 'ENERGY_STATION'];
app.get('/api/models/stations', wrap(async (req, res) => {
    const siteCode = String(req.query.siteCode || '').trim();
    const { rows: stations } = await q(`
        SELECT a.asset_code, a.name, a.model_ref FROM assets a JOIN sites s ON s.id = a.site_id
        WHERE a.asset_type = ANY($1) AND ($2 = '' OR s.site_code = $2)
        ORDER BY array_position($1, a.asset_type), a.asset_code
    `, [STATION_ASSET_TYPES, siteCode]);
    const { rows: versions } = await q(`
        SELECT id, asset_code, file_uri, model_ref, file_size_bytes, metadata, created_at
        FROM model_versions WHERE asset_code = ANY($1) ORDER BY created_at DESC, id
    `, [stations.map((s) => s.asset_code)]);
    res.set('Cache-Control', 'no-store').json({
        maxBytes: MODEL_UPLOAD_LIMIT,
        items: stations.map((s) => ({
            assetCode: s.asset_code,
            name: s.name,
            modelRef: s.model_ref,
            available: modelFileAvailable(s.model_ref),
            versions: versions
                .filter((v) => v.asset_code === s.asset_code && modelFileAvailable(v.file_uri || v.model_ref))
                .map((v) => ({
                    id: v.id,
                    ref: v.file_uri || v.model_ref,
                    fileName: v.metadata?.originalName || '随系统部署的模型',
                    size: Number(v.file_size_bytes) || null,
                    uploadedBy: v.metadata?.uploadedBy || null,
                    createdAt: v.created_at,
                    current: (v.file_uri || v.model_ref) === s.model_ref,
                })),
        })),
    });
}));

// 恢复到某个历史版本；versionId 为空 = 撤下模型 (站房只显示数据)
app.post('/api/models/activate', wrap(async (req, res) => {
    const assetCode = String(req.body?.assetCode || '').trim();
    const versionId = req.body?.versionId || null;
    if (!assetCode) return badRequest(res, 'assetCode 不能为空');
    let modelRef = null;
    if (versionId) {
        const v = (await q('SELECT file_uri, model_ref FROM model_versions WHERE id = $1 AND asset_code = $2', [versionId, assetCode])).rows[0];
        if (!v) return res.status(404).json({ error: 'version_not_found', message: '该站房没有这个版本' });
        modelRef = v.file_uri || v.model_ref;
        if (!modelFileAvailable(modelRef)) return res.status(409).json({ error: 'file_missing', message: '该版本的文件已不存在，无法恢复' });
    }
    const updated = await inTransaction(async (db) => {
        const { rowCount } = await bindAssetModel(db, { assetCode, modelRef, versionId });
        if (rowCount) {
            await db.query(`INSERT INTO audit_log (entity_type, entity_id, action, actor, detail) VALUES ('model_binding', $1, $2, $3, $4)`,
                [assetCode, versionId ? 'RESTORE_MODEL' : 'REMOVE_MODEL', req.user?.username || req.user?.sub || null, JSON.stringify({ versionId, modelRef })]);
        }
        return rowCount;
    });
    if (!updated) return res.status(404).json({ error: 'asset_not_found', message: '没有这个站房' });
    res.json({ ok: true, assetCode, modelRef });
}));

// 批量模型绑定（UAIR 映射骨架）：把已上传/交付的 GLB 路径批量绑定到资产，
// 供 3D 拾取、告警高亮、槽位绑定命中真实精模。body: { bindings: [{assetCode, modelRef}] }
app.post('/api/models/bind', wrap(async (req, res) => {
    const bindings = Array.isArray(req.body?.bindings) ? req.body.bindings : [];
    if (!bindings.length || bindings.length > 5000) return res.status(400).json({ error: 'bindings_required', message: 'body.bindings 需为 1~5000 条 [{assetCode, modelRef}]' });
    const results = { bound: 0, missingAsset: 0, invalidRef: 0, errors: [] };
    for (const b of bindings) {
        const assetCode = String(b?.assetCode || '').trim();
        const modelRef = String(b?.modelRef || '').trim();
        if (!assetCode || !modelRef) { results.invalidRef++; continue; }
        // modelRef 仅允许站内路径或 http(s) URI，防路径注入/外链
        if (!/^(https?:\/\/|\/(uploaded-models|models)\/)/.test(modelRef)) { results.invalidRef++; results.errors.push({ assetCode, reason: 'modelRef 必须为 /uploaded-models/...、/models/... 或 http(s) URI' }); continue; }
        const { rowCount } = await q(`UPDATE assets SET model_ref=$1, parameters = parameters || $2::jsonb, updated_at=NOW() WHERE asset_code=$3`, [modelRef, JSON.stringify({ slotBinding: { slotRef: assetCode, modelRef } }), assetCode]);
        if (rowCount === 0) results.missingAsset++;
        else results.bound++;
    }
    await q(`INSERT INTO audit_log (entity_type, entity_id, action, actor, detail) VALUES ('model_binding', 'batch', 'BIND_MODELS', $1, $2)`, [req.user?.username || req.user?.sub || null, JSON.stringify(results)]);
    res.json(results);
}));

// 近 24h 遥测行数在大表上要扫几秒：缓存并后台刷新，接口本身不等全表计数
const TELEMETRY_COUNT_TTL = 10 * 60 * 1000;
const telemetryCount = { n: 0, at: 0, pending: null };
function refreshTelemetryCount() {
    telemetryCount.pending ||= q(`SELECT COUNT(*)::int AS n FROM telemetry_data WHERE ts >= NOW() - INTERVAL '24 hours'`)
        .then(({ rows }) => { telemetryCount.n = rows[0].n; telemetryCount.at = Date.now(); })
        .catch((err) => console.warn('[API] telemetry count failed:', err.message))
        .finally(() => { telemetryCount.pending = null; });
    return telemetryCount.pending;
}
async function getTelemetry24h() {
    if (telemetryCount.n > 0) {
        if (Date.now() - telemetryCount.at > TELEMETRY_COUNT_TTL) refreshTelemetryCount();
        return telemetryCount.n;
    }
    // 尚无缓存：先给一个有上限的快速计数，同时后台做精确计数
    const { rows } = await q(`SELECT COUNT(*)::int AS n FROM (
        SELECT 1 FROM telemetry_data WHERE ts >= NOW() - INTERVAL '24 hours' LIMIT 10000) c`);
    if (rows[0].n < 10000) return rows[0].n;
    refreshTelemetryCount();
    return rows[0].n;
}

app.get('/api/readiness', wrap(async (req, res) => {
    const checks = {};
    try {
        const [sites, assets, telemetry, topicBindings, modelVersions, users] = await Promise.all([
            q('SELECT COUNT(*)::int AS n FROM sites'),
            q('SELECT COUNT(*)::int AS n FROM assets'),
            getTelemetry24h(),
            q('SELECT COUNT(*)::int AS n FROM topic_layer_bindings'),
            q('SELECT COUNT(*)::int AS n FROM model_versions'),
            q('SELECT COUNT(*)::int AS n FROM users'),
        ]);
        checks.database = true;
        checks.storageMode = useObjectStorage() ? 's3' : 'local';
        checks.sites = sites.rows[0].n;
        checks.assets = assets.rows[0].n;
        checks.telemetry24h = telemetry;
        checks.topicBindings = topicBindings.rows[0].n;
        checks.modelVersions = modelVersions.rows[0].n;
        checks.users = users.rows[0].n;
        checks.frontendDist = fs.existsSync(path.join(webDist, 'index.html'));
        checks.templates = fs.existsSync(path.join(frontendPath, 'templates'));
        checks.jwtSecretConfigured = Boolean(process.env.JWT_SECRET) && process.env.JWT_SECRET.length >= 32;
        checks.jwtSecretStrong = checks.jwtSecretConfigured;
        checks.nodeEnv = process.env.NODE_ENV || 'development';
        checks.productionNodeEnv = checks.nodeEnv === 'production';
        checks.publicDemoGets = PUBLIC_DEMO_GETS;
        checks.publicDemoOff = !PUBLIC_DEMO_GETS;
        checks.allowPublicDemoInProd = ALLOW_PUBLIC_DEMO_IN_PROD;
        checks.corsNotWildcard = process.env.NODE_ENV !== 'production' || (process.env.CORS_ORIGIN && process.env.CORS_ORIGIN !== '*' && process.env.CORS_ORIGIN !== '<MUST_SET_IN_PROD>');
        checks.demoSlotBindingOff = process.env.DEMO_PUBLIC_SLOT_BINDING !== '1';
        checks.helmetCsp = process.env.HELMET_CSP === 'strict';
        checks.streamingUpload = true;
        checks.batchIngestor = batchIngestor.getMetrics();
    } catch (err) {
        checks.database = false;
        checks.error = err.message;
    }
    const publicDemoAllowed = checks.allowPublicDemoInProd && checks.publicDemoGets;
    const required = [
        checks.database,
        checks.sites > 0,
        checks.assets > 0,
        checks.topicBindings > 0,
        checks.telemetry24h > 0,
        checks.modelVersions > 0,
        checks.frontendDist,
        checks.productionNodeEnv,
        checks.jwtSecretStrong,
        checks.corsNotWildcard,
        checks.publicDemoOff || publicDemoAllowed,
        checks.demoSlotBindingOff,
    ];
    const ready = required.every(Boolean);
    res.status(ready ? 200 : 503).json({
        ready,
        mode: ready ? (publicDemoAllowed ? 'public-demo' : 'deployable-demo') : 'incomplete',
        checks,
        next: ready
            ? ['Connect real gateways or import customer telemetry when available.', 'Upload supplier-authored GLB models and bind them to assets.', 'Replace buffered upload MVP with streaming upload before large GLB production use.']
            : ['Run database init.sql.', 'Build frontend dist.', 'Import assets/topic bindings/telemetry or enable offline seed.', 'Set NODE_ENV=production for deployment so demo public GETs default closed.'],
    });
}));

function modelFileAvailable(fileUri) {
    if (!fileUri) return false;
    if (/^https?:\/\//i.test(fileUri)) return true;
    const clean = String(fileUri).replace(/^\/+/, '');
    if (clean.startsWith('uploaded-models/')) {
        const rel = clean.replace(/^uploaded-models\//, '').split('/').map(decodeURIComponent).join(path.sep);
        const target = path.resolve(modelUploadRoot, rel);
        return target.startsWith(modelUploadRoot + path.sep) && fs.existsSync(target);
    }
    const candidates = [clean];
    if (/\.gltf$/i.test(clean)) candidates.push(clean.replace(/\.gltf$/i, '.glb'));
    const roots = [webDist, frontendPath, path.join(__dirname, 'public')].map((r) => path.resolve(r));
    return roots.some((root) => candidates.some((rel) => {
        const target = path.resolve(root, rel);
        return target.startsWith(root + path.sep) && fs.existsSync(target);
    }));
}

app.get('/api/energy/summary', wrap(async (req, res) => {
    const siteCode = String(req.query.siteCode || '').trim();
    // 园区模型站点 (不带 siteCode = 两园区合计)：与实时快照同源
    if (demoPlant() && (!siteCode || plant.isSite(siteCode))) return res.json(plant.energy(siteCode || null));
    const siteFilter = siteCode ? 'AND s.site_code = $1' : '';
    const params = siteCode ? [siteCode] : [];
    const values = await q(`
        SELECT td.metric_name, td.metric_value, td.ts, a.asset_type, a.level_code, s.site_code, s.name AS site_name
        FROM telemetry_data td
        JOIN assets a ON a.asset_code = td.asset_code
        JOIN sites s ON s.id = a.site_id
        WHERE td.ts >= NOW() - INTERVAL '24 hours' ${siteFilter}
        ORDER BY td.ts ASC
        LIMIT 20000
    `, params);
    const rows = values.rows;
    const energyPattern = new RegExp(ENERGY_METRIC_PATTERN, 'i');
    const energyRows = rows.filter((r) => energyPattern.test(r.metric_name));
    // 没有电量类指标就不出能耗数字 (功率采样求和不是能量)
    if (!energyRows.length) return res.json(energyDemoSummary(siteCode));

    const powerRows = rows.filter((r) => /kw|mw|power|load|demand|功率|负荷|需量/i.test(r.metric_name));
    const sum = (list) => list.reduce((n, r) => n + Number(r.metric_value || 0), 0);
    const max = (list) => list.reduce((n, r) => Math.max(n, Number(r.metric_value || 0)), 0);
    const total = sum(energyRows);
    const peak = max(powerRows.length ? powerRows : rows);
    const byHour = new Map();
    for (const r of (powerRows.length ? powerRows : rows)) {
        const h = new Date(r.ts).getHours();
        byHour.set(h, Math.max(byHour.get(h) || 0, Number(r.metric_value || 0)));
    }
    const load = [...Array(24)].map((_, h) => Number((byHour.get(h) || 0).toFixed(2)));
    const systemMap = new Map();
    for (const r of energyRows) {
        const key = energySystemName(r);
        systemMap.set(key, (systemMap.get(key) || 0) + Number(r.metric_value || 0));
    }
    const systemTotal = Math.max(1, [...systemMap.values()].reduce((a, b) => a + b, 0));
    const systems = [...systemMap.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([name, value]) => [name, Math.round((value / systemTotal) * 100)]);
    const siteMap = new Map();
    for (const r of energyRows) {
        const key = r.site_name || r.site_code;
        siteMap.set(key, (siteMap.get(key) || 0) + Number(r.metric_value || 0));
    }
    const compare = [...siteMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, value]) => [name, Number(value.toFixed(1)), 'kWh']);
    res.json({
        mode: 'telemetry',
        siteCode: siteCode || null,
        kpis: [
            { label: '今日综合能耗', value: Number(total.toFixed(1)), unit: 'kWh', trend: '实时聚合' },
            { label: '最大需量', value: Number(peak.toFixed(2)), unit: 'kW', trend: '24h峰值' },
            { label: '采集点数', value: rows.length, unit: '点', trend: '24h' },
            { label: '数据来源', value: energyRows.length, unit: '条', trend: 'telemetry_data' },
        ],
        load,
        compare,
        systems,
    });
}));

function energySystemName(row) {
    const text = `${row.metric_name} ${row.asset_type} ${row.level_code}`.toLowerCase();
    if (/air|compress|空压/.test(text)) return '空压';
    if (/chiller|cool|cold|制冷|冷/.test(text)) return '制冷';
    if (/heat|thermal|蒸汽|热/.test(text)) return '工艺热';
    if (/light|office|照明|办公/.test(text)) return '照明办公';
    return '动力电';
}

// 非园区模型站点且无电量数据：如实返回"暂无"，不编造与园区快照矛盾的数字
function energyDemoSummary(siteCode) {
    return {
        mode: 'demo-fallback',
        siteCode: siteCode || null,
        kpis: [
            { label: '今日用电量', value: '--', unit: 'MWh', trend: '暂无数据' },
            { label: '最大需量', value: '--', unit: 'MW', trend: '暂无数据' },
            { label: '实时负荷', value: '--', unit: 'MW', trend: '暂无数据' },
            { label: '今日碳排放', value: '--', unit: 'tCO2', trend: '暂无数据' },
        ],
        load: [],
        compare: demoPlant()?.compare() || [],
        systems: [],
    };
}

app.get('/api/points', wrap(async (req, res) => {
    const { assetCode, metricName } = req.query;
    let sql = `SELECT p.*, a.asset_code FROM telemetry_points p JOIN assets a ON a.id = p.asset_id`;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (assetCode) add('a.asset_code', assetCode);
    if (metricName) add('p.metric_name', metricName);
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    const { limit, offset } = getPagination(req, { defaultLimit: 200, maxLimit: 2000 });
    const countSql = `SELECT COUNT(*)::int AS n FROM (${sql}) _c`;
    const dataSql = `${sql} ORDER BY p.point_code LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([
        q(countSql, params).then(r => r.rows[0].n),
        q(dataSql, [...params, limit, offset]),
    ]);
    res.json({ items: rows, total, limit, offset });
}));

app.post('/api/points', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.assetCode, { required: true, max: 120, pattern: SAFE_CODE_RE, label: 'assetCode' })
        || validateString(b.pointCode, { required: true, max: 200, pattern: SAFE_CODE_RE, label: 'pointCode' })
        || validateString(b.name, { required: true, max: 200, pattern: SAFE_NAME_RE, label: 'name' })
        || validateString(b.metricName, { required: true, max: 120, pattern: SAFE_CODE_RE, label: 'metricName' })
        || validateString(b.unit, { max: 40, label: 'unit' })
        || validateString(b.dataType, { max: 20, pattern: SAFE_CODE_RE, label: 'dataType' })
        || validateString(b.protocol, { max: 80, label: 'protocol' })
        || validateString(b.addressRef, { max: 200, label: 'addressRef' })
        || validateString(b.frequency, { max: 40, label: 'frequency' })
        || validateString(b.qualityRule, { max: 200, label: 'qualityRule' });
    if (err) return badRequest(res, err);
    const asset = (await q('SELECT id FROM assets WHERE asset_code = $1', [b.assetCode])).rows[0];
    if (!asset) return res.status(404).json({ error: 'asset_not_found', assetCode: b.assetCode });
    const warnLow = b.warnLow !== undefined && b.warnLow !== '' && !isNaN(Number(b.warnLow)) ? Number(b.warnLow) : null;
    const warnHigh = b.warnHigh !== undefined && b.warnHigh !== '' && !isNaN(Number(b.warnHigh)) ? Number(b.warnHigh) : null;
    const alarmLow = b.alarmLow !== undefined && b.alarmLow !== '' && !isNaN(Number(b.alarmLow)) ? Number(b.alarmLow) : null;
    const alarmHigh = b.alarmHigh !== undefined && b.alarmHigh !== '' && !isNaN(Number(b.alarmHigh)) ? Number(b.alarmHigh) : null;
    const scale = b.scale !== undefined && b.scale !== '' && !isNaN(Number(b.scale)) ? Number(b.scale) : 1;
    try {
        const { rows } = await q(`
            INSERT INTO telemetry_points
                (id, asset_id, point_code, name, metric_name, unit, data_type, protocol, address_ref, scale, frequency,
                 warn_low, warn_high, alarm_low, alarm_high, quality_rule, attributes)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
            RETURNING *
        `, [genId('point'), asset.id, b.pointCode, b.name, b.metricName, b.unit || null, b.dataType || 'AI',
            b.protocol || null, b.addressRef || null, scale, b.frequency || null,
            warnLow, warnHigh, alarmLow, alarmHigh, b.qualityRule || null, JSON.stringify(b.attributes || {})]);
        await q(`INSERT INTO audit_log (entity_type, entity_id, action, actor, detail) VALUES ('point', $1, 'CREATE', $2, $3)`,
            [rows[0].id, req.user?.username || req.user?.sub || null, JSON.stringify({ pointCode: b.pointCode, assetCode: b.assetCode })]);
        await refreshThresholdCache();
        res.status(201).json(rows[0]);
    } catch (e) {
        if (e.code === '23505') return res.status(409).json({ error: 'point_code_exists' });
        throw e;
    }
}));

app.patch('/api/points/:id', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' })
        || validateString(b.name, { max: 200, pattern: SAFE_NAME_RE, label: 'name' })
        || validateString(b.metricName, { max: 120, pattern: SAFE_CODE_RE, label: 'metricName' })
        || validateString(b.unit, { max: 40, label: 'unit' })
        || validateString(b.dataType, { max: 20, pattern: SAFE_CODE_RE, label: 'dataType' })
        || validateString(b.protocol, { max: 80, label: 'protocol' })
        || validateString(b.addressRef, { max: 200, label: 'addressRef' })
        || validateString(b.frequency, { max: 40, label: 'frequency' })
        || validateString(b.qualityRule, { max: 200, label: 'qualityRule' });
    if (err) return badRequest(res, err);
    const fields = []; const params = [];
    const set = (col, val) => { params.push(val); fields.push(`${col}=$${params.length}`); };
    const num = (v) => v !== undefined && v !== '' && !isNaN(Number(v)) ? Number(v) : null;
    if (b.name !== undefined) set('name', b.name);
    if (b.metricName !== undefined) set('metric_name', b.metricName);
    if (b.unit !== undefined) set('unit', b.unit || null);
    if (b.dataType !== undefined) set('data_type', b.dataType || 'AI');
    if (b.protocol !== undefined) set('protocol', b.protocol || null);
    if (b.addressRef !== undefined) set('address_ref', b.addressRef || null);
    if (b.scale !== undefined) set('scale', num(b.scale) ?? 1);
    if (b.frequency !== undefined) set('frequency', b.frequency || null);
    if (b.warnLow !== undefined) set('warn_low', num(b.warnLow));
    if (b.warnHigh !== undefined) set('warn_high', num(b.warnHigh));
    if (b.alarmLow !== undefined) set('alarm_low', num(b.alarmLow));
    if (b.alarmHigh !== undefined) set('alarm_high', num(b.alarmHigh));
    if (b.qualityRule !== undefined) set('quality_rule', b.qualityRule || null);
    if (b.attributes !== undefined) set('attributes', JSON.stringify(b.attributes || {}));
    if (!fields.length) return res.status(400).json({ error: 'nothing_to_update' });
    params.push(req.params.id);
    const { rows } = await q(`UPDATE telemetry_points SET ${fields.join(', ')}, updated_at=NOW() WHERE id=$${params.length} RETURNING *`, params);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    await q(`INSERT INTO audit_log (entity_type, entity_id, action, actor, detail) VALUES ('point', $1, 'UPDATE', $2, $3)`,
        [rows[0].id, req.user?.username || req.user?.sub || null, JSON.stringify({ pointCode: rows[0].point_code })]);
    await refreshThresholdCache();
    res.json(rows[0]);
}));

app.delete('/api/points/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q('DELETE FROM telemetry_points WHERE id = $1 RETURNING id, point_code', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    await q(`INSERT INTO audit_log (entity_type, entity_id, action, actor, detail) VALUES ('point', $1, 'DELETE', $2, $3)`,
        [rows[0].id, req.user?.username || req.user?.sub || null, JSON.stringify({ pointCode: rows[0].point_code })]);
    await refreshThresholdCache();
    res.json({ ok: true, deleted: rows[0] });
}));

// ==========================================================================
// API · 审计日志 (只读查询；写入由后端各写操作自动插入)
// ==========================================================================
app.get('/api/audit-logs', wrap(async (req, res) => {
    const { entityType, entityId, action, actor, start, end } = req.query;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (entityType) add('entity_type', entityType);
    if (entityId) add('entity_id', entityId);
    if (action) add('action', action);
    if (actor) add('actor', actor);
    if (start) { params.push(new Date(start).toISOString()); where.push(`created_at >= $${params.length}`); }
    if (end) { params.push(new Date(end).toISOString()); where.push(`created_at <= $${params.length}`); }
    let baseSql = 'SELECT * FROM audit_log';
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const { limit, offset } = getPagination(req, { defaultLimit: 100, maxLimit: 1000 });
    const sql = `${baseSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([
        countTotal(baseSql, params),
        q(sql, [...params, limit, offset]),
    ]);
    res.json({ items: rows, total, limit, offset });
}));

// ==========================================================================
// 微型 CSV 解析器 (支持引号包裹、字段内逗号、""转义、CRLF；首行为表头)
// 不引入额外依赖，保持镜像精简。
// ==========================================================================
function parseCsv(text) {
    if (!text || !String(text).trim()) return [];
    // 去除 UTF-8 BOM (Excel「CSV UTF-8」另存会在开头加 ﻿)
    const s = String(text).replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const rows = [];
    let field = '', row = [], inQ = false;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (inQ) {
            if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
            else field += c;
        } else if (c === '"') inQ = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
        else field += c;
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    if (rows.length === 0) return [];
    const header = rows.shift().map((h) => h.trim());
    return rows
        .filter((r) => r.some((v) => v !== '' && v != null))
        .map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

const csvNum = (v) => (v === '' || v == null || isNaN(Number(v))) ? null : Number(v);
const stableKey = (...parts) => parts
    .filter((p) => p != null && p !== '')
    .join('-')
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .slice(0, 180);
// 规范化行对象的列名：去首尾空格 (兼容 Excel 表头多余空格)
const normRow = (r) => Object.fromEntries(Object.entries(r || {}).map(([k, v]) => [String(k).trim(), v]));
// 收集标准列以外、且非空的多余列 (Level 1 零丢失归集)
function extraCols(row, knownKeys) {
    const extra = {};
    for (const [k, v] of Object.entries(row)) {
        if (!knownKeys.has(k) && v !== '' && v != null) extra[k] = v;
    }
    return extra;
}
const SITE_COLS = new Set(['site_code', 'name', 'region', 'address', 'lat', 'lon', 'latitude', 'longitude', 'scene_key', 'overview_ref', 'keywords']);
const ASSET_COLS = new Set(['site_code', 'parent_code', 'asset_code', 'name', 'asset_type', 'level_code', 'industry_tags', 'location', 'model_ref']);
const POINT_COLS = new Set(['asset_code', 'point_code', 'name', 'metric_name', 'unit', 'data_type', 'protocol', 'address_ref', 'scale', 'frequency', 'warn_low', 'warn_high', 'alarm_low', 'alarm_high']);
const TOPIC_BINDING_COLS = new Set(['site_code', 'system_code', 'asset_code', 'semantic_role', 'station_kind', 'segment_code', 'route_order', 'from_asset_code', 'to_asset_code', 'flow_direction', 'phase']);

// 将「表头键值」行数组映射为导入 bundle (CSV 与 xlsx 共用；列名见 templates/field-guide.md)
// 标准列映射到字段；多余列归集到 metadata/parameters/attributes 弹性 JSON，确保零丢失。
function mapImportRows(siteRows = [], assetRows = [], pointRows = [], topicBindingRows = []) {
    const sites = siteRows.map(normRow).map((r) => ({
        siteCode: r.site_code, name: r.name, region: r.region, address: r.address,
        lat: csvNum(r.lat || r.latitude),
        lon: csvNum(r.lon || r.longitude),
        metadata: {
            ...extraCols(r, SITE_COLS),
            sceneKey: r.scene_key || r.site_code,
            overviewRef: r.overview_ref || null,
            keywords: r.keywords || null,
        },
    }));
    const assets = assetRows.map(normRow).map((r) => ({
        siteCode: r.site_code, parentCode: r.parent_code, assetCode: r.asset_code, name: r.name,
        assetType: r.asset_type, levelCode: r.level_code, industryTags: r.industry_tags,
        location: r.location, modelRef: r.model_ref,
        parameters: extraCols(r, ASSET_COLS),
    }));
    const points = pointRows.map(normRow).map((r) => ({
        assetCode: r.asset_code, pointCode: r.point_code, name: r.name, metricName: r.metric_name,
        unit: r.unit, dataType: r.data_type, protocol: r.protocol, addressRef: r.address_ref,
        scale: csvNum(r.scale), frequency: r.frequency,
        warnLow: csvNum(r.warn_low), warnHigh: csvNum(r.warn_high),
        alarmLow: csvNum(r.alarm_low), alarmHigh: csvNum(r.alarm_high),
        attributes: extraCols(r, POINT_COLS),
    }));
    const topicBindings = topicBindingRows.map(normRow).map((r) => ({
        siteCode: r.site_code,
        systemCode: String(r.system_code || '').toUpperCase(),
        assetCode: r.asset_code,
        semanticRole: r.semantic_role,
        stationKind: r.station_kind,
        segmentCode: r.segment_code,
        routeOrder: csvNum(r.route_order),
        fromAssetCode: r.from_asset_code,
        toAssetCode: r.to_asset_code,
        flowDirection: r.flow_direction,
        phase: r.phase,
        properties: extraCols(r, TOPIC_BINDING_COLS),
    }));
    return { sites, assets, points, topicBindings };
}

// CSV 文本 -> bundle
function csvToImportBundle({ sitesCsv, assetsCsv, pointsCsv, topicBindingsCsv }) {
    return mapImportRows(parseCsv(sitesCsv), parseCsv(assetsCsv), parseCsv(pointsCsv), parseCsv(topicBindingsCsv));
}

// xlsx 工作簿 Buffer -> bundle (按 sheet 名匹配，兼容中英文)
const SHEET_ALIASES = {
    sites: ['sites', '基地', '生产基地', 'site'],
    assets: ['assets', '资产', '资产树', 'asset'],
    points: ['points', '测点', '测点台账', 'point'],
    topicBindings: ['topic-bindings', 'topic_bindings', 'topic bindings', 'topic', 'topic-layer-bindings', '专题图层'],
};
function pickSheet(wb, key) {
    const aliases = SHEET_ALIASES[key];
    const name = wb.SheetNames.find((n) => aliases.includes(String(n).trim().toLowerCase()) || aliases.includes(String(n).trim()));
    if (!name) return [];
    return XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '' });
}
function xlsxToImportBundle(buffer) {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    return mapImportRows(pickSheet(wb, 'sites'), pickSheet(wb, 'assets'), pickSheet(wb, 'points'), pickSheet(wb, 'topicBindings'));
}

// ==========================================================================
// 导入核心 (JSON 与 CSV 两个入口共用)；单事务、幂等、父子两遍写入。
//   payload: { sites?, gateways?, assets[], points?, projectId?, profileId?, committedBy? }
// ==========================================================================
async function runImport(payload = {}) {
    const assets = Array.isArray(payload.assets) ? payload.assets : [];
    const points = Array.isArray(payload.points) ? payload.points : [];
    const topicBindings = Array.isArray(payload.topicBindings) ? payload.topicBindings : [];
    const sites = Array.isArray(payload.sites) ? payload.sites : [];
    const gateways = Array.isArray(payload.gateways) ? payload.gateways : [];
    if (assets.length === 0 && sites.length === 0 && points.length === 0 && topicBindings.length === 0) {
        const e = new Error('sites, assets, points, or topicBindings is required');
        e.status = 400;
        throw e;
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        for (const s of sites) {
            await client.query(`
                INSERT INTO sites (id, site_code, name, region, address, lat, lon, status, metadata)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
                ON CONFLICT (site_code) DO UPDATE SET
                    name=EXCLUDED.name, region=EXCLUDED.region, address=EXCLUDED.address,
                    lat=EXCLUDED.lat, lon=EXCLUDED.lon, metadata=EXCLUDED.metadata, updated_at=NOW()
            `, [s.id || genId('site'), s.siteCode || s.site_code, s.name, s.region || null, s.address || null,
                s.lat ?? null, s.lon ?? null, s.status || 'active', JSON.stringify(s.metadata || {})]);
        }
        for (const g of gateways) {
            const siteRow = (await client.query('SELECT id FROM sites WHERE site_code = $1 OR id = $1', [g.siteCode || g.siteId])).rows[0];
            if (!siteRow) continue;
            await client.query(`
                INSERT INTO edge_gateways (id, site_id, gateway_code, name, location, status)
                VALUES ($1,$2,$3,$4,$5,$6)
                ON CONFLICT (gateway_code) DO UPDATE SET name=EXCLUDED.name, location=EXCLUDED.location, updated_at=NOW()
            `, [g.id || genId('gw'), siteRow.id, g.gatewayCode || g.gateway_code, g.name, g.location || null, g.status || 'unknown']);
        }

        // 第一遍：写入资产 (parent_id 暂为 NULL)
        for (const a of assets) {
            const siteRow = (await client.query('SELECT id FROM sites WHERE site_code = $1 OR id = $1', [a.siteCode || a.siteId || 'site-default'])).rows[0];
            const siteId = siteRow?.id || 'site-default';
            await client.query(`
                INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, industry_tags, model_ref, location, status, parameters)
                VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                ON CONFLICT (asset_code) DO UPDATE SET
                    site_id=EXCLUDED.site_id, name=EXCLUDED.name, asset_type=EXCLUDED.asset_type,
                    level_code=EXCLUDED.level_code, industry_tags=EXCLUDED.industry_tags,
                    model_ref=EXCLUDED.model_ref, location=EXCLUDED.location,
                    parameters=EXCLUDED.parameters, updated_at=NOW()
            `, [a.id || genId('asset'), siteId, a.assetCode || a.asset_code, a.name,
                a.assetType || 'GENERIC', a.levelCode || 'DEVICE', a.industryTags || null,
                a.modelRef || null, a.location || null, a.status || 'NORMAL', JSON.stringify(a.parameters || {})]);
        }
        // 第二遍：根据 parentCode 解析并回填 parent_id
        for (const a of assets) {
            const parentCode = a.parentCode || a.parent_code;
            if (!parentCode) continue;
            await client.query(`
                UPDATE assets SET parent_id = (SELECT id FROM assets WHERE asset_code = $1), updated_at=NOW()
                WHERE asset_code = $2
            `, [parentCode, a.assetCode || a.asset_code]);
        }

        // 测点
        for (const p of points) {
            const assetRow = (await client.query('SELECT id FROM assets WHERE asset_code = $1', [p.assetCode || p.asset_code])).rows[0];
            if (!assetRow) continue;
            await client.query(`
                INSERT INTO telemetry_points
                    (id, asset_id, point_code, name, metric_name, unit, data_type, protocol, address_ref, scale, frequency, warn_low, warn_high, alarm_low, alarm_high, quality_rule, attributes)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
                ON CONFLICT (point_code) DO UPDATE SET
                    name=EXCLUDED.name, metric_name=EXCLUDED.metric_name, unit=EXCLUDED.unit,
                    warn_low=EXCLUDED.warn_low, warn_high=EXCLUDED.warn_high,
                    alarm_low=EXCLUDED.alarm_low, alarm_high=EXCLUDED.alarm_high,
                    attributes=EXCLUDED.attributes, updated_at=NOW()
            `, [p.id || genId('point'), assetRow.id, p.pointCode || p.point_code, p.name,
                p.metricName || p.metric_name, p.unit || null, p.dataType || 'AI', p.protocol || null,
                p.addressRef || null, p.scale ?? 1, p.frequency || null,
                p.warnLow ?? null, p.warnHigh ?? null, p.alarmLow ?? null, p.alarmHigh ?? null, p.qualityRule || null,
                JSON.stringify(p.attributes || {})]);
        }

        for (const b of topicBindings) {
            const siteRow = (await client.query('SELECT id FROM sites WHERE site_code = $1 OR id = $1', [b.siteCode || b.site_code || 'SITE-DEFAULT'])).rows[0];
            const assetRow = (await client.query('SELECT asset_code FROM assets WHERE asset_code = $1', [b.assetCode || b.asset_code])).rows[0];
            const systemCode = String(b.systemCode || b.system_code || '').toUpperCase();
            if (!siteRow || !assetRow || !systemCode) continue;
            const segmentCode = b.segmentCode || b.segment_code || null;
            const id = b.id || stableKey('topic', siteRow.id, systemCode, assetRow.asset_code, segmentCode || b.semanticRole || b.semantic_role || 'asset');
            await client.query(`
                INSERT INTO topic_layer_bindings
                    (id, site_id, system_code, asset_code, semantic_role, station_kind, segment_code, route_order, from_asset_code, to_asset_code, flow_direction, phase, properties)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
                ON CONFLICT (id) DO UPDATE SET
                    semantic_role=EXCLUDED.semantic_role,
                    station_kind=EXCLUDED.station_kind,
                    segment_code=EXCLUDED.segment_code,
                    route_order=EXCLUDED.route_order,
                    from_asset_code=EXCLUDED.from_asset_code,
                    to_asset_code=EXCLUDED.to_asset_code,
                    flow_direction=EXCLUDED.flow_direction,
                    phase=EXCLUDED.phase,
                    properties=EXCLUDED.properties,
                    updated_at=NOW()
            `, [id, siteRow.id, systemCode, assetRow.asset_code, b.semanticRole || b.semantic_role || 'asset',
                b.stationKind || b.station_kind || null, segmentCode, b.routeOrder ?? b.route_order ?? null,
                b.fromAssetCode || b.from_asset_code || null, b.toAssetCode || b.to_asset_code || null,
                b.flowDirection || b.flow_direction || null, b.phase || null, JSON.stringify(b.properties || {})]);
        }

        const counts = { sites: sites.length, gateways: gateways.length, assets: assets.length, points: points.length, topicBindings: topicBindings.length };
        const jobId = genId('import');
        await client.query(`
            INSERT INTO asset_import_jobs (id, project_id, profile_id, status, counts, committed_by)
            VALUES ($1,$2,$3,'committed',$4,$5)
        `, [jobId, payload.projectId || null, payload.profileId || null, JSON.stringify(counts), payload.committedBy || 'system']);

        await client.query('COMMIT');
        await refreshThresholdCache(); // 导入可能新增/变更阈值
        return { jobId, counts };
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

// JSON 批量导入
app.post('/api/assets/import', async (req, res) => {
    try {
        res.status(201).json(await runImport(req.body || {}));
    } catch (err) {
        console.error('[IMPORT] error:', err.message);
        res.status(err.status || 400).json({ error: 'import_failed', message: err.message });
    }
});

// CSV 批量导入：body { sitesCsv?, assetsCsv, pointsCsv?, committedBy?, projectId?, profileId? }
app.post('/api/assets/import/csv', async (req, res) => {
    try {
        const b = req.body || {};
        const bundle = csvToImportBundle(b);
        const out = await runImport({ ...bundle, projectId: b.projectId, profileId: b.profileId, committedBy: b.committedBy });
        res.status(201).json({ ...out, parsed: { sites: bundle.sites.length, assets: bundle.assets.length, points: bundle.points.length, topicBindings: bundle.topicBindings.length } });
    } catch (err) {
        console.error('[IMPORT-CSV] error:', err.message);
        res.status(err.status || 400).json({ error: 'import_failed', message: err.message });
    }
});

// Excel(.xlsx) 直传导入：客户用默认 Excel 填好后直接上传整本工作簿 (raw 二进制)
//   按 sheet 名匹配 sites/assets/points (兼容中英文)，复用同一导入核心。
app.post('/api/assets/import/xlsx',
    express.raw({ type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'application/octet-stream'], limit: '20mb' }),
    async (req, res) => {
        try {
            if (!req.body || !req.body.length) return res.status(400).json({ error: 'empty_body', message: '请以 raw 二进制上传 .xlsx 文件' });
            const bundle = xlsxToImportBundle(req.body);
            const out = await runImport({ ...bundle, committedBy: req.query.committedBy });
            res.status(201).json({ ...out, parsed: { sites: bundle.sites.length, assets: bundle.assets.length, points: bundle.points.length, topicBindings: bundle.topicBindings.length } });
        } catch (err) {
            console.error('[IMPORT-XLSX] error:', err.message);
            res.status(err.status || 400).json({ error: 'import_failed', message: err.message });
        }
    });

// 生成 .xlsx 导入模板 (5 个 sheet：sites/assets/points/topic-bindings/device-type-catalog)，客户下载后用 Excel 直接填
app.get('/api/asset-import/templates/xlsx', (req, res) => {
    try {
        const dir = path.join(frontendPath, 'templates');
        const wb = XLSX.utils.book_new();
        const addSheet = (sheetName, csvFile) => {
            const rows = parseCsv(fs.readFileSync(path.join(dir, csvFile), 'utf8'));
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{}]), sheetName);
        };
        addSheet('sites', 'sites-template.csv');
        addSheet('assets', 'assets-template.csv');
        addSheet('points', 'points-template.csv');
        addSheet('topic-bindings', 'topic-bindings-template.csv');
        addSheet('device-type-catalog', 'device-type-catalog.csv');
        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="asset-import-template.xlsx"');
        res.end(buf);
    } catch (err) {
        res.status(500).json({ error: 'template_failed', message: err.message });
    }
});

// 导入模板与字段说明 (现场工程师下载后填写，再上传)
app.get('/api/asset-import/templates', (req, res) => {
    res.json({
        description: '推荐下载 Excel 模板填写后直接上传 .xlsx；也支持分张 CSV 上传',
        upload: {
            xlsx: 'POST /api/assets/import/xlsx (raw .xlsx 二进制)',
            csv: 'POST /api/assets/import/csv (body: { sitesCsv, assetsCsv, pointsCsv, topicBindingsCsv })',
        },
        templates: [
            { name: 'Excel导入模板(推荐,含5个sheet)', file: '/api/asset-import/templates/xlsx' },
            { name: '生产基地模板(CSV)', file: '/templates/sites-template.csv' },
            { name: '资产树模板(CSV)', file: '/templates/assets-template.csv' },
            { name: '测点台账模板(CSV)', file: '/templates/points-template.csv' },
            { name: '专题图层绑定模板(CSV)', file: '/templates/topic-bindings-template.csv' },
            { name: '设备类型字典(100类)', file: '/templates/device-type-catalog.csv' },
            { name: '字段填写说明', file: '/templates/field-guide.md' },
            { name: '专题图层绑定说明', file: '/templates/topic-bindings-guide.md' },
        ],
    });
});

// ==========================================================================
// API · 设备 (兼容旧前端 /api/devices: 返回设备级资产)
// ==========================================================================
app.get('/api/devices', wrap(async (req, res) => {
    const { rows } = await q(`SELECT asset_code AS id, name, location, status, site_id, updated_at FROM assets WHERE level_code = 'DEVICE' ORDER BY asset_code`);
    res.json(rows);
}));

// ==========================================================================
// API · 时序遥测 (history / latest)；deviceId 与 assetCode 等价
// ==========================================================================
app.get('/api/history', wrap(async (req, res) => {
    const assetCode = req.query.assetCode || req.query.deviceId;
    const { metricName } = req.query;
    if (!assetCode) return res.status(400).json({ error: 'assetCode (or deviceId) is required' });
    const lim = Math.min(parseInt(req.query.limit, 10) || 100, 1000);
    const useHourly = req.query.aggregate === 'hourly' || req.query.aggregate === '1h';
    const start = req.query.start ? new Date(req.query.start) : null;
    const end = req.query.end ? new Date(req.query.end) : null;

    // 若请求小时聚合且 continuous aggregate 存在，则查 telemetry_hourly
    let hourlyAvailable = false;
    if (useHourly) {
        try {
            const { rows } = await q(`SELECT 1 FROM pg_matviews WHERE matviewname = 'telemetry_hourly'`);
            hourlyAvailable = rows.length > 0;
        } catch { hourlyAvailable = false; }
    }

    let sql;
    const params = [assetCode];
    if (hourlyAvailable) {
        sql = `SELECT metric_name, avg_value AS metric_value, min_value AS min_value, max_value AS max_value, sample_count, bucket AS ts
               FROM telemetry_hourly WHERE asset_code = $1`;
        if (metricName) { params.push(metricName); sql += ` AND metric_name = $${params.length}`; }
        if (start && !isNaN(start)) { params.push(start.toISOString()); sql += ` AND bucket >= $${params.length}`; }
        if (end && !isNaN(end)) { params.push(end.toISOString()); sql += ` AND bucket <= $${params.length}`; }
        params.push(lim); sql += ` ORDER BY bucket DESC LIMIT $${params.length}`;
    } else {
        sql = 'SELECT metric_name, metric_value, raw_value, ts FROM telemetry_data WHERE asset_code = $1';
        if (metricName) { params.push(metricName); sql += ` AND metric_name = $${params.length}`; }
        if (start && !isNaN(start)) { params.push(start.toISOString()); sql += ` AND ts >= $${params.length}`; }
        if (end && !isNaN(end)) { params.push(end.toISOString()); sql += ` AND ts <= $${params.length}`; }
        params.push(lim); sql += ` ORDER BY ts DESC LIMIT $${params.length}`;
    }
    const { rows } = await q(sql, params);
    res.json({ assetCode, metricName: metricName || null, limit: lim, aggregate: hourlyAvailable ? 'hourly' : 'raw', data: rows });
}));

app.get('/api/latest', wrap(async (req, res) => {
    const assetCode = req.query.assetCode || req.query.deviceId;
    if (!assetCode) return res.status(400).json({ error: 'assetCode (or deviceId) is required' });
    const { rows } = await q(`
        SELECT DISTINCT ON (metric_name) metric_name, metric_value, raw_value, ts
        FROM telemetry_data WHERE asset_code = $1 ORDER BY metric_name, ts DESC
    `, [assetCode]);
    const data = {};
    for (const r of rows) data[r.metric_name] = { value: r.metric_value, raw: r.raw_value, ts: r.ts };
    res.json({ assetCode, data });
}));

// ==========================================================================
// API · 告警
// ==========================================================================
app.get('/api/alarms', wrap(async (req, res) => {
    const { assetCode, status, level, siteCode } = req.query;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (assetCode) add('ae.asset_code', assetCode);
    if (status) add('ae.status', status);
    if (level) add('ae.level', level);
    let baseSql = 'SELECT ae.* FROM alarm_events ae';
    if (siteCode) {
        params.push(siteCode);
        baseSql += ' JOIN assets a ON a.asset_code = ae.asset_code JOIN sites s ON s.id = a.site_id';
        where.push(`s.site_code = $${params.length}`);
    }
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const { limit, offset } = getPagination(req, { defaultLimit: 200, maxLimit: 2000 });
    const sql = `${baseSql} ORDER BY ae.occurred_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([
        countTotal(baseSql, params),
        q(sql, [...params, limit, offset]),
    ]);
    res.json({ items: rows, total, limit, offset });
}));

// 确认 / 关闭告警
app.patch('/api/alarms/:id', wrap(async (req, res) => {
    const { status, actor } = req.body || {};
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' })
        || validateString(actor, { max: 80, label: 'actor' });
    if (err) return badRequest(res, err);
    if (!['ACK', 'CLOSED', 'OPEN'].includes(status)) return res.status(400).json({ error: 'invalid status' });
    const closedAt = status === 'CLOSED' ? 'NOW()' : 'NULL';
    const { rows } = await q(`
        UPDATE alarm_events SET status=$1, acked_by=$2, closed_at=${closedAt}, updated_at=NOW()
        WHERE id=$3 RETURNING *
    `, [status, actor || null, req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(rows[0]);
}));

// 告警一键转工单
app.post('/api/alarms/:id/workorder', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const alarm = (await q('SELECT * FROM alarm_events WHERE id = $1', [req.params.id])).rows[0];
    if (!alarm) return res.status(404).json({ error: 'not_found' });
    const b = req.body || {};
    const bodyErr = validateString(b.title, { max: 200, label: 'title' })
        || validateString(b.assignee, { max: 80, label: 'assignee' })
        || validateString(b.priority, { max: 20, pattern: SAFE_CODE_RE, label: 'priority' })
        || validateString(b.description, { max: 2000, label: 'description' });
    if (bodyErr) return badRequest(res, bodyErr);
    const { rows } = await q(`
        INSERT INTO workorders (id, alarm_id, asset_code, title, status, assignee, priority, source, description)
        VALUES ($1,$2,$3,$4,'OPEN',$5,$6,'alarm',$7) RETURNING *
    `, [genId('wo'), alarm.id, alarm.asset_code, b.title || alarm.title,
        b.assignee || null, b.priority || (alarm.level === 'ALARM' ? 'HIGH' : 'MEDIUM'),
        b.description || alarm.threshold_text || null]);
    res.status(201).json(rows[0]);
}));

// ==========================================================================
// API · 工单
// ==========================================================================
const WORKORDER_STATUSES = ['OPEN', 'DISPATCHED', 'IN_PROGRESS', 'PENDING_PARTS', 'DONE', 'CANCELLED', 'ACCEPTED'];
const WORKORDER_STATUS_FLOW = {
    OPEN: ['DISPATCHED', 'CANCELLED'],
    DISPATCHED: ['IN_PROGRESS', 'CANCELLED'],
    IN_PROGRESS: ['PENDING_PARTS', 'DONE', 'CANCELLED'],
    PENDING_PARTS: ['IN_PROGRESS', 'DONE'],
    DONE: ['ACCEPTED', 'IN_PROGRESS'],
    ACCEPTED: [],
    CANCELLED: ['OPEN'],
};

function isValidStatusTransition(from, to) {
    return WORKORDER_STATUS_FLOW[from]?.includes(to);
}

async function logWorkorderAction(workorderId, action, actor, detail = {}) {
    await q(`
        INSERT INTO workorder_audit_logs (id, workorder_id, action, actor, detail)
        VALUES ($1,$2,$3,$4,$5)
    `, [genId('woa'), workorderId, action, actor, JSON.stringify(detail)]);
}

app.get('/api/workorders', wrap(async (req, res) => {
    const { assetCode, status } = req.query;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (assetCode) add('asset_code', assetCode);
    if (status) add('status', status);
    let baseSql = 'SELECT * FROM workorders';
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const { limit, offset } = getPagination(req, { defaultLimit: 100, maxLimit: 1000 });
    const sql = `${baseSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([
        countTotal(baseSql, params),
        q(sql, [...params, limit, offset]),
    ]);
    res.json({ items: rows, total, limit, offset });
}));

app.get('/api/workorders/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const wo = (await q('SELECT * FROM workorders WHERE id = $1', [req.params.id])).rows[0];
    if (!wo) return res.status(404).json({ error: 'not_found' });
    const [parts, logs] = await Promise.all([
        q('SELECT * FROM workorder_spare_parts WHERE workorder_id = $1 ORDER BY created_at', [req.params.id]).then(r => r.rows),
        q('SELECT * FROM workorder_audit_logs WHERE workorder_id = $1 ORDER BY created_at DESC', [req.params.id]).then(r => r.rows),
    ]);
    res.json({ ...wo, parts, auditLogs: logs });
}));

app.post('/api/workorders', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.assetCode, { required: true, max: 120, pattern: SAFE_CODE_RE, label: 'assetCode' })
        || validateString(b.title, { required: true, max: 200, label: 'title' })
        || validateString(b.assignee, { max: 80, label: 'assignee' })
        || validateString(b.priority, { max: 20, pattern: SAFE_CODE_RE, label: 'priority' })
        || validateString(b.description, { max: 2000, label: 'description' });
    if (err) return badRequest(res, err);
    const { rows } = await q(`
        INSERT INTO workorders (id, asset_code, title, status, assignee, priority, source, description)
        VALUES ($1,$2,$3,'OPEN',$4,$5,'manual',$6) RETURNING *
    `, [genId('wo'), b.assetCode, b.title, b.assignee || null, b.priority || 'MEDIUM', b.description || null]);
    await logWorkorderAction(rows[0].id, 'CREATE', req.user?.username || req.user?.sub || null, { title: b.title });
    res.status(201).json(rows[0]);
}));

app.patch('/api/workorders/:id', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' })
        || validateString(b.status, { max: 20, pattern: SAFE_CODE_RE, label: 'status' })
        || validateString(b.assignee, { max: 80, label: 'assignee' })
        || validateString(b.priority, { max: 20, pattern: SAFE_CODE_RE, label: 'priority' })
        || validateString(b.acceptanceNote, { max: 2000, label: 'acceptanceNote' });
    if (err) return badRequest(res, err);
    const current = (await q('SELECT status, assignee FROM workorders WHERE id = $1', [req.params.id])).rows[0];
    if (!current) return res.status(404).json({ error: 'not_found' });
    if (b.status && !WORKORDER_STATUSES.includes(b.status)) return res.status(400).json({ error: 'invalid_status' });
    if (b.status && b.status !== current.status && !isValidStatusTransition(current.status, b.status)) {
        return res.status(400).json({ error: 'invalid_status_transition', from: current.status, to: b.status });
    }
    // 工单指派属管理级操作：OPERATOR 不能改派负责人 (只能处理)
    if (b.assignee !== undefined && req.user.role === 'OPERATOR') {
        return res.status(403).json({ error: 'forbidden', message: '指派负责人需管理员权限' });
    }
    // 验收状态只能由 ADMIN 以上操作
    if (b.status === 'ACCEPTED' && !ADMIN_UP.includes(req.user.role)) {
        return res.status(403).json({ error: 'forbidden', message: '验收工单需管理员权限' });
    }
    const { rows } = await q(`
        UPDATE workorders SET
            status   = COALESCE($1, status),
            assignee = COALESCE($2, assignee),
            priority = COALESCE($3, priority),
            updated_at = NOW()
        WHERE id = $4 RETURNING *
    `, [b.status || null, b.assignee || null, b.priority || null, req.params.id]);
    if (b.status && b.status !== current.status) {
        await logWorkorderAction(req.params.id, `STATUS_${b.status}`, req.user?.username || req.user?.sub || null,
            { fromStatus: current.status, acceptanceNote: b.acceptanceNote || null });
    }
    res.json(rows[0]);
}));

// 工单备件
app.get('/api/workorders/:id/parts', wrap(async (req, res) => {
    const { rows } = await q('SELECT * FROM workorder_spare_parts WHERE workorder_id = $1 ORDER BY created_at', [req.params.id]);
    res.json({ items: rows });
}));

app.post('/api/workorders/:id/parts', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' })
        || validateString(b.partCode, { required: true, max: 80, label: 'partCode' })
        || validateString(b.name, { required: true, max: 200, pattern: SAFE_NAME_RE, label: 'name' })
        || validateString(b.unit, { max: 40, label: 'unit' })
        || validateString(b.status, { max: 40, label: 'status' });
    if (err) return badRequest(res, err);
    const { rows } = await q(`
        INSERT INTO workorder_spare_parts (id, workorder_id, part_code, name, quantity, unit, status)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *
    `, [genId('wop'), req.params.id, b.partCode, b.name, b.quantity ?? 1, b.unit || null, b.status || 'PLANNED']);
    await logWorkorderAction(req.params.id, 'ADD_PART', req.user?.username || req.user?.sub || null, { partCode: b.partCode, name: b.name });
    res.status(201).json(rows[0]);
}));

app.patch('/api/workorders/:id/parts/:partId', wrap(async (req, res) => {
    const b = req.body || {};
    const { rows } = await q(`
        UPDATE workorder_spare_parts SET status = COALESCE($1, status), updated_at = NOW()
        WHERE id = $2 AND workorder_id = $3 RETURNING *
    `, [b.status || null, req.params.partId, req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    await logWorkorderAction(req.params.id, 'UPDATE_PART', req.user?.username || req.user?.sub || null, { partId: req.params.partId, status: b.status });
    res.json(rows[0]);
}));

// ==========================================================================
// API · 报表中心
// ==========================================================================
app.get('/api/reports/energy', wrap(async (req, res) => {
    const siteCode = String(req.query.siteCode || '').trim();
    const days = Math.min(parseInt(req.query.days, 10) || 7, 90);
    const siteFilter = siteCode ? 'AND s.site_code = $2' : '';
    const params = siteCode ? [days, siteCode] : [days];
    const { rows } = await q(`
        SELECT
            DATE_TRUNC('day', td.ts) AS day,
            td.metric_name,
            AVG(td.metric_value) AS avg_value,
            MIN(td.metric_value) AS min_value,
            MAX(td.metric_value) AS max_value,
            SUM(td.metric_value) AS total_value,
            COUNT(*) AS sample_count
        FROM telemetry_data td
        JOIN assets a ON a.asset_code = td.asset_code
        JOIN sites s ON s.id = a.site_id
        WHERE td.ts >= NOW() - INTERVAL '${siteCode ? '$1' : '$1'} days' ${siteFilter}
        GROUP BY day, td.metric_name
        ORDER BY day DESC, td.metric_name
    `, params);
    res.json({ siteCode: siteCode || null, days, items: rows });
}));

app.get('/api/reports/alarms', wrap(async (req, res) => {
    const siteCode = String(req.query.siteCode || '').trim();
    const days = Math.min(parseInt(req.query.days, 10) || 7, 90);
    const siteFilter = siteCode ? 'AND s.site_code = $2' : '';
    const params = siteCode ? [days, siteCode] : [days];
    const { rows } = await q(`
        SELECT
            DATE_TRUNC('day', ae.occurred_at) AS day,
            ae.level,
            COUNT(*) AS count,
            COUNT(*) FILTER (WHERE ae.status <> 'CLOSED') AS open_count
        FROM alarm_events ae
        JOIN assets a ON a.asset_code = ae.asset_code
        JOIN sites s ON s.id = a.site_id
        WHERE ae.occurred_at >= NOW() - INTERVAL '${siteCode ? '$1' : '$1'} days' ${siteFilter}
        GROUP BY day, ae.level
        ORDER BY day DESC, ae.level
    `, params);
    res.json({ siteCode: siteCode || null, days, items: rows });
}));

app.get('/api/reports/workorders', wrap(async (req, res) => {
    const days = Math.min(parseInt(req.query.days, 10) || 30, 180);
    const { rows } = await q(`
        SELECT
            DATE_TRUNC('day', created_at) AS day,
            status,
            COUNT(*) AS count
        FROM workorders
        WHERE created_at >= NOW() - INTERVAL '$1 days'
        GROUP BY day, status
        ORDER BY day DESC, status
    `, [days]);
    res.json({ days, items: rows });
}));

// ==========================================================================
// 前端 SPA 回退
// ==========================================================================
const TOPIC_LAYER_DEMO = {
    ELECTRICAL: {
        title: '电力专题',
        color: '#67e8f9',
        metrics: ['暂无实时数据'],
        stationLinks: [{ code: 'SUBSTATION-01', name: '总变电站', kind: 'substation' }],
        semanticAssets: [
            { assetCode: 'ELEC-SEG-01', name: '总变至一号厂房主干', assetType: 'CABLE_SEGMENT', role: 'trunk' },
            { assetCode: 'ELEC-SEG-02', name: '总变至二号厂房主干', assetType: 'CABLE_SEGMENT', role: 'trunk' },
            { assetCode: 'TR-01', name: '1号变压器', assetType: 'TRANSFORMER', role: 'station-equipment' },
        ],
    },
    THERMAL: {
        title: '热网专题',
        color: '#f59e0b',
        metrics: ['暂无实时数据'],
        stationLinks: [{ code: 'HEAT-EX-01', name: '换热站', kind: 'thermal-station' }],
        semanticAssets: [
            { assetCode: 'THERM-SEG-01', name: '热源至研发楼主管', assetType: 'PIPE_SEGMENT', role: 'supply' },
            { assetCode: 'THERM-SEG-02', name: '生产区回水主管', assetType: 'PIPE_SEGMENT', role: 'return' },
            { assetCode: 'PUMP-01', name: '循环泵组', assetType: 'PUMP', role: 'station-equipment' },
        ],
    },
    ENERGY: {
        title: '能源管理',
        color: '#4ade80',
        metrics: ['暂无实时数据'],
        stationLinks: [
            { code: 'AIR-STATION-01', name: '空压机站', kind: 'air-compressor-station' },
            { code: 'CHILLER-01', name: '制冷机站', kind: 'chiller-station' },
        ],
        semanticAssets: [
            { assetCode: 'METER-ELEC-01', name: '总电表', assetType: 'ENERGY_METER', role: 'meter' },
            { assetCode: 'AIR-STATION-01', name: '空压机站', assetType: 'ENERGY_STATION', role: 'station' },
            { assetCode: 'CHILLER-01', name: '制冷机站', assetType: 'ENERGY_STATION', role: 'station' },
        ],
    },
    SAFETY: {
        title: '安全与应急',
        color: '#f43f5e',
        metrics: ['围栏 2', '作业票 1', '气体点 4', '应急通道 3'],
        stationLinks: [
            { code: 'SAFETY-FENCE-01', name: 'B区电子围栏', kind: 'safety-fence' },
            { code: 'CONFINED-SPACE-01', name: '受限空间 A1', kind: 'confined-space' },
        ],
        semanticAssets: [
            { assetCode: 'SAFETY-FENCE-01', name: 'B区电子围栏', assetType: 'SAFETY_FENCE', role: 'fence' },
            { assetCode: 'CONFINED-SPACE-01', name: '受限空间 A1', assetType: 'CONFINED_SPACE', role: 'confined_space' },
        ],
    },
};

function buildTopicLayerFromRows(systemCode, siteCode, base, rows) {
    const semanticAssets = rows.map((r) => ({
        assetCode: r.asset_code,
        name: r.name,
        assetType: r.asset_type,
        levelCode: r.level_code,
        role: r.semantic_role,
        stationKind: r.station_kind,
        segmentCode: r.segment_code,
        routeOrder: r.route_order,
        fromAssetCode: r.from_asset_code,
        toAssetCode: r.to_asset_code,
        flowDirection: r.flow_direction,
        phase: r.phase,
        location: r.location,
        modelRef: r.model_ref,
        properties: r.properties || {},
    }));
    const stationLinks = rows
        .filter((r) => r.station_kind || String(r.semantic_role || '').includes('station'))
        .map((r) => ({
            code: r.asset_code,
            name: r.name,
            kind: r.station_kind || 'station',
            role: r.semantic_role,
        }));
    const networkSegments = semanticAssets
        .filter((a) => a.segmentCode || a.fromAssetCode || a.toAssetCode)
        .sort((a, b) => (a.routeOrder ?? 9999) - (b.routeOrder ?? 9999));
    return {
        systemCode,
        siteCode,
        mode: 'db-semantic',
        title: base.title,
        color: base.color,
        metrics: base.metrics,
        stationLinks: stationLinks.length ? stationLinks : base.stationLinks,
        semanticAssets,
        networkSegments,
        summary: {
            assetCount: semanticAssets.length,
            stationCount: stationLinks.length,
            segmentCount: networkSegments.length,
            metricCount: base.metrics.length,
        },
    };
}

app.get('/api/topic-layers/:systemCode', wrap(async (req, res) => {
    const systemCode = String(req.params.systemCode || '').toUpperCase();
    let layer = TOPIC_LAYER_DEMO[systemCode];
    if (!layer) return res.status(404).json({ error: 'topic_layer_not_found', systemCode });
    // 顶部指标取园区快照；siteCode 可传 site_code 或 site id，缺省为苏州园区
    const wanted = String(req.query.siteCode || 'SITE-EAST-01');
    const plantSite = demoPlant()?.siteCodes().find((c) => c === wanted || SITE_META[c]?.id === wanted);
    if (plantSite) layer = { ...layer, metrics: plant.topicMetrics(systemCode, plantSite) || layer.metrics };
    const params = [systemCode];
    let where = 'b.system_code = $1';
    if (req.query.siteCode) {
        params.push(req.query.siteCode);
        where += ` AND (s.site_code = $${params.length} OR s.id = $${params.length})`;
    }
    const { rows } = await q(`
        SELECT b.*, a.name, a.asset_type, a.level_code, a.location, a.model_ref, s.site_code
        FROM topic_layer_bindings b
        JOIN assets a ON a.asset_code = b.asset_code
        JOIN sites s ON s.id = b.site_id
        WHERE ${where}
        ORDER BY b.route_order NULLS LAST, b.asset_code
    `, params);
    if (rows.length) return res.json(buildTopicLayerFromRows(systemCode, req.query.siteCode || rows[0].site_code, layer, rows));
    res.json({
        systemCode,
        siteCode: req.query.siteCode || null,
        mode: 'demo-fallback',
        summary: {
            assetCount: layer.semanticAssets.length,
            stationCount: layer.stationLinks.length,
            metricCount: layer.metrics.length,
        },
        ...layer,
    });
}));

app.get('/api/stations/:assetCode', wrap(async (req, res) => {
    const assetCode = req.params.assetCode;
    const asset = (await q(`
        SELECT a.*, s.site_code, s.name AS site_name
        FROM assets a JOIN sites s ON s.id = a.site_id
        WHERE a.asset_code = $1
    `, [assetCode])).rows[0];
    if (!asset) return res.status(404).json({ error: 'station_not_found', assetCode });
    const children = (await q(`
        SELECT asset_code, name, asset_type, level_code, status, health_score, model_ref, location
        FROM assets WHERE parent_id = $1 ORDER BY level_code, asset_code LIMIT 50
    `, [asset.id])).rows;
    const points = (await q(`
        SELECT p.point_code, p.name, p.metric_name, p.unit, p.data_type, p.warn_low, p.warn_high, p.alarm_low, p.alarm_high
        FROM telemetry_points p
        WHERE p.asset_id = $1
        ORDER BY p.metric_name, p.point_code
        LIMIT 80
    `, [asset.id])).rows;
    const latest = (await q(`
        SELECT DISTINCT ON (metric_name) metric_name, metric_value, raw_value, quality, ts
        FROM telemetry_data
        WHERE asset_code = $1
        ORDER BY metric_name, ts DESC
    `, [assetCode])).rows;
    const alarms = (await q(`
        SELECT id, title, level, status, metric_name, value_text, threshold_text, occurred_at
        FROM alarm_events
        WHERE asset_code = $1 AND status <> 'CLOSED'
        ORDER BY occurred_at DESC
        LIMIT 20
    `, [assetCode])).rows;
    const latestByMetric = new Map(latest.map((r) => [r.metric_name, r]));
    const metrics = points.slice(0, 8).map((p) => {
        const v = latestByMetric.get(p.metric_name);
        return {
            code: p.point_code,
            name: p.name,
            metricName: p.metric_name,
            value: v?.metric_value ?? null,
            unit: p.unit,
            quality: v?.quality || 'NO_DATA',
            ts: v?.ts || null,
        };
    });
    res.json({
        mode: 'db-station',
        asset,
        model: { ref: asset.model_ref, available: modelFileAvailable(asset.model_ref) },
        children,
        metrics,
        latest,
        openAlarms: alarms,
        summary: {
            childCount: children.length,
            pointCount: points.length,
            liveMetricCount: latest.length,
            openAlarmCount: alarms.length,
        },
    });
}));

app.get('/api/stations/:assetCode/history', wrap(async (req, res) => {
    const assetCode = req.params.assetCode;
    const limit = Math.min(parseInt(req.query.limit, 10) || 60, 300);
    const metricNames = String(req.query.metricNames || '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 6);
    const params = [assetCode, limit];
    let metricFilter = '';
    if (metricNames.length) {
        params.push(metricNames);
        metricFilter = `AND metric_name = ANY($${params.length})`;
    }
    const { rows } = await q(`
        SELECT metric_name, metric_value, quality, ts
        FROM (
            SELECT metric_name, metric_value, quality, ts,
                   ROW_NUMBER() OVER (PARTITION BY metric_name ORDER BY ts DESC) AS rn
            FROM telemetry_data
            WHERE asset_code = $1 ${metricFilter}
        ) t
        WHERE rn <= $2
        ORDER BY metric_name, ts ASC
    `, params);
    const byMetric = new Map();
    rows.forEach((r) => {
        if (!byMetric.has(r.metric_name)) byMetric.set(r.metric_name, []);
        byMetric.get(r.metric_name).push({ value: r.metric_value, quality: r.quality, ts: r.ts });
    });
    res.json({
        assetCode,
        limit,
        series: [...byMetric.entries()].map(([metricName, points]) => ({ metricName, points })),
    });
}));

// ==========================================================================
// API · 智能巡检 PC 版
// ==========================================================================
const INSPECTION_STATUSES = ['PLANNED', 'IN_PROGRESS', 'DONE', 'OVERDUE'];
const RECORD_RESULT_TYPES = ['OK', 'NG', 'NA', 'OVERRIDE'];

app.get('/api/inspection-routes', wrap(async (req, res) => {
    const { limit, offset } = getPagination(req, { defaultLimit: 200, maxLimit: 1000 });
    const where = []; const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (req.query.siteCode) add('site_code', req.query.siteCode);
    if (req.query.status) add('status', req.query.status);
    let baseSql = 'SELECT * FROM inspection_routes';
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const sql = `${baseSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([countTotal(baseSql, params), q(sql, [...params, limit, offset])]);
    res.json({ items: rows, total, limit, offset });
}));

app.post('/api/inspection-routes', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.name, { required: true, max: 200, label: 'name' })
        || validateString(b.siteCode, { max: 80, pattern: SAFE_CODE_RE, label: 'siteCode' })
        || validateString(b.frequency, { max: 40, pattern: SAFE_CODE_RE, label: 'frequency' });
    if (err) return badRequest(res, err);
    const checkpoints = Array.isArray(b.checkpoints) ? b.checkpoints : [];
    if (checkpoints.length === 0) return badRequest(res, 'checkpoints 至少包含一个检查点');
    const site = (await q('SELECT id FROM sites WHERE site_code = $1 OR id = $1', [b.siteCode || 'site-east-01'])).rows[0];
    if (!site) return res.status(400).json({ error: 'site_not_found' });
    const points = checkpoints.map((cp) => ({ asset_code: cp.assetCode, item_code: cp.itemCode || cp.name, standard: cp.standard || '' }));
    const routeCode = b.routeCode || genId('route');
    const { rows } = await q(`
        INSERT INTO inspection_routes (id, site_id, route_code, name, frequency, status, points, metadata)
        VALUES ($1,$2,$3,$4,$5,'active',$6,$7) RETURNING *
    `, [genId('ir'), site.id, routeCode, b.name, b.frequency || 'daily', JSON.stringify(points),
        JSON.stringify({ ...b.metadata, checkpoints })]);
    res.status(201).json(rows[0]);
}));

app.patch('/api/inspection-routes/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const b = req.body || {};
    const fields = []; const params = [];
    const set = (col, val) => { params.push(val); fields.push(`${col}=$${params.length}`); };
    if (b.name !== undefined) { const e = validateString(b.name, { required: true, max: 200, label: 'name' }); if (e) return badRequest(res, e); set('name', b.name); }
    if (b.frequency !== undefined) set('frequency', b.frequency);
    if (b.status !== undefined) { if (!INSPECTION_STATUSES.includes(b.status)) return badRequest(res, 'invalid_status'); set('status', b.status); }
    if (b.checkpoints !== undefined) {
        const points = (Array.isArray(b.checkpoints) ? b.checkpoints : []).map((cp) => ({ asset_code: cp.assetCode, item_code: cp.itemCode || cp.name, standard: cp.standard || '' }));
        set('points', JSON.stringify(points));
        set('metadata', JSON.stringify({ ...b.metadata, checkpoints: b.checkpoints }));
    }
    if (b.metadata !== undefined && b.checkpoints === undefined) set('metadata', JSON.stringify(b.metadata || {}));
    if (!fields.length) return badRequest(res, 'nothing_to_update');
    params.push(req.params.id);
    const { rows } = await q(`UPDATE inspection_routes SET ${fields.join(', ')}, updated_at=NOW() WHERE id=$${params.length} RETURNING *`, params);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(rows[0]);
}));

app.delete('/api/inspection-routes/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    await q('DELETE FROM inspection_records WHERE route_id = $1', [req.params.id]);
    const { rows } = await q('DELETE FROM inspection_routes WHERE id = $1 RETURNING id', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true });
}));

app.get('/api/inspection-routes/:id/records', wrap(async (req, res) => {
    const { rows } = await q('SELECT * FROM inspection_records WHERE route_id = $1 ORDER BY created_at DESC', [req.params.id]);
    res.json({ items: rows });
}));

app.post('/api/inspection-routes/:id/records', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' })
        || validateString(b.assetCode, { required: true, max: 120, pattern: SAFE_CODE_RE, label: 'assetCode' })
        || validateString(b.itemCode, { required: true, max: 120, label: 'itemCode' })
        || validateString(b.result, { required: true, max: 20, label: 'result' })
        || validateString(b.inspectedBy, { max: 80, label: 'inspectedBy' });
    if (err) return badRequest(res, err);
    const route = (await q('SELECT id, site_id FROM inspection_routes WHERE id = $1', [req.params.id])).rows[0];
    if (!route) return res.status(404).json({ error: 'route_not_found' });
    const { rows } = await q(`
        INSERT INTO inspection_records (id, route_id, asset_code, item_code, result, value, note, photo_url, inspected_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *
    `, [genId('irc'), req.params.id, b.assetCode, b.itemCode, b.result,
        b.value || null, b.note || null, b.photoUrl || null, b.inspectedBy || req.user?.username || null]);
    res.status(201).json(rows[0]);
}));

// ==========================================================================
// API · 备件库存 (spare-parts) —— DB 化样板 (原 mock-api 子系统迁出)
// 契约与原 mock 一致 (camelCase)；list 返回 {items,total,limit,offset}。
// ==========================================================================
const sparePartRow = (r) => r && ({
    id: r.id, partCode: r.part_code, name: r.name, category: r.category,
    quantity: r.quantity, unit: r.unit, reorderLevel: r.reorder_level,
    location: r.location, status: r.status, siteCode: r.site_code,
    createdAt: r.created_at, updatedAt: r.updated_at,
});
const sparePartTxRow = (r) => r && ({
    id: r.id, partId: r.part_id, type: r.type, quantity: r.quantity,
    operator: r.operator, note: r.note, createdAt: r.created_at,
});
const SPARE_PART_FILTERS = [
    ['partCode', 'part_code'], ['name', 'name'], ['category', 'category'],
    ['status', 'status'], ['location', 'location'], ['siteCode', 'site_code'],
];

app.get('/api/spare-parts', wrap(async (req, res) => {
    const { limit, offset } = getPagination(req, { defaultLimit: 20, maxLimit: 200 });
    const where = []; const params = [];
    for (const [qKey, col] of SPARE_PART_FILTERS) {
        const val = req.query[qKey];
        if (val !== undefined && String(val).trim()) {
            params.push(`%${String(val).toLowerCase()}%`);
            where.push(`LOWER(${col}) LIKE $${params.length}`);
        }
    }
    let baseSql = 'SELECT * FROM spare_parts';
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const sql = `${baseSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([countTotal(baseSql, params), q(sql, [...params, limit, offset])]);
    res.json({ items: rows.map(sparePartRow), total, limit, offset });
}));

app.get('/api/spare-parts/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q('SELECT * FROM spare_parts WHERE id=$1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(sparePartRow(rows[0]));
}));

app.post('/api/spare-parts', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.name, { required: true, max: 200, label: 'name' })
        || validateString(b.partCode, { max: 80, pattern: SAFE_CODE_RE, label: 'partCode' })
        || validateString(b.category, { max: 60, label: 'category' })
        || validateString(b.unit, { max: 20, label: 'unit' })
        || validateString(b.location, { max: 120, label: 'location' })
        || validateString(b.status, { max: 30, label: 'status' })
        || validateString(b.siteCode, { max: 80, pattern: SAFE_CODE_RE, label: 'siteCode' });
    if (err) return badRequest(res, err);
    const id = genId('sp');
    const qty = Number.isFinite(Number(b.quantity)) ? Number(b.quantity) : 0;
    const reorder = Number.isFinite(Number(b.reorderLevel)) ? Number(b.reorderLevel) : 0;
    const partCode = b.partCode || `PART-${id.split('-').pop()}`;
    const { rows } = await q(`
        INSERT INTO spare_parts (id, part_code, name, category, quantity, unit, reorder_level, location, status, site_code)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *
    `, [id, partCode, b.name, b.category || null, qty, b.unit || null, reorder, b.location || null, b.status || 'normal', b.siteCode || null]);
    res.status(201).json(sparePartRow(rows[0]));
}));

app.patch('/api/spare-parts/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const b = req.body || {};
    const fields = []; const params = [];
    const set = (col, val) => { params.push(val); fields.push(`${col}=$${params.length}`); };
    if (b.name !== undefined) { const e = validateString(b.name, { required: true, max: 200, label: 'name' }); if (e) return badRequest(res, e); set('name', b.name); }
    if (b.partCode !== undefined) set('part_code', b.partCode);
    if (b.category !== undefined) set('category', b.category);
    if (b.quantity !== undefined) set('quantity', Number.isFinite(Number(b.quantity)) ? Number(b.quantity) : 0);
    if (b.unit !== undefined) set('unit', b.unit);
    if (b.reorderLevel !== undefined) set('reorder_level', Number.isFinite(Number(b.reorderLevel)) ? Number(b.reorderLevel) : 0);
    if (b.location !== undefined) set('location', b.location);
    if (b.status !== undefined) set('status', b.status);
    if (b.siteCode !== undefined) set('site_code', b.siteCode);
    if (!fields.length) return badRequest(res, 'nothing_to_update');
    params.push(req.params.id);
    const { rows } = await q(`UPDATE spare_parts SET ${fields.join(', ')}, updated_at=NOW() WHERE id=$${params.length} RETURNING *`, params);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(sparePartRow(rows[0]));
}));

app.delete('/api/spare-parts/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q('DELETE FROM spare_parts WHERE id=$1 RETURNING id', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true }); // FK ON DELETE CASCADE 自动清理出入库流水
}));

app.get('/api/spare-parts/:id/transactions', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { limit, offset } = getPagination(req, { defaultLimit: 20, maxLimit: 200 });
    const baseSql = 'SELECT * FROM spare_part_transactions WHERE part_id=$1';
    const sql = `${baseSql} ORDER BY created_at DESC LIMIT $2 OFFSET $3`;
    const [total, { rows }] = await Promise.all([countTotal(baseSql, [req.params.id]), q(sql, [req.params.id, limit, offset])]);
    res.json({ items: rows.map(sparePartTxRow), total, limit, offset });
}));

app.post('/api/spare-parts/:id/transactions', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const b = req.body || {};
    const typeErr = validateString(b.type, { required: true, max: 20, pattern: SAFE_CODE_RE, label: 'type' });
    if (typeErr) return badRequest(res, typeErr);
    const part = (await q('SELECT id FROM spare_parts WHERE id=$1', [req.params.id])).rows[0];
    if (!part) return res.status(404).json({ error: 'not_found' });
    const qty = Number.isFinite(Number(b.quantity)) ? Number(b.quantity) : 0;
    const { rows } = await q(`
        INSERT INTO spare_part_transactions (id, part_id, type, quantity, operator, note)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
    `, [genId('spt'), req.params.id, b.type, qty, b.operator || req.user?.username || null, b.note || null]);
    res.status(201).json(sparePartTxRow(rows[0]));
}));

// ==========================================================================
// API · 巡检执行 (inspection-tasks / inspector-tracks / inspection-reports)
// DB 化 (原 mock-api 子系统迁出)；契约与 mock 一致 (camelCase)。
// 巡检路线 inspection_routes 与记录 inspection_records 此前已真实，此处补齐执行层。
// ==========================================================================
const inspectionTaskRow = (r) => r && ({
    id: r.id, taskCode: r.task_code, title: r.title, assetCode: r.asset_code,
    status: r.status, assignedTo: r.assigned_to, dueAt: r.due_at,
    createdAt: r.created_at, updatedAt: r.updated_at,
});
const inspectorTrackRow = (r) => r && ({
    id: r.id, inspectorName: r.inspector_name, routeCode: r.route_code,
    startedAt: r.started_at, finishedAt: r.finished_at, pointsCount: r.points_count,
    createdAt: r.created_at,
});
const inspectionReportRow = (r) => r && ({
    id: r.id, taskId: r.task_id, reportCode: r.report_code, summary: r.summary,
    score: r.score, generatedAt: r.generated_at, createdAt: r.created_at,
});

// --- 巡检任务 ---
app.get('/api/inspection-tasks', wrap(async (req, res) => {
    const { limit, offset } = getPagination(req, { defaultLimit: 20, maxLimit: 200 });
    const where = []; const params = [];
    const add = (col, val) => { if (String(val || '').trim()) { params.push(`%${String(val).toLowerCase()}%`); where.push(`LOWER(${col}) LIKE $${params.length}`); } };
    add('asset_code', req.query.assetCode); add('status', req.query.status); add('assigned_to', req.query.assignedTo);
    let baseSql = 'SELECT * FROM inspection_tasks';
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const sql = `${baseSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([countTotal(baseSql, params), q(sql, [...params, limit, offset])]);
    res.json({ items: rows.map(inspectionTaskRow), total, limit, offset });
}));
app.get('/api/inspection-tasks/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q('SELECT * FROM inspection_tasks WHERE id=$1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(inspectionTaskRow(rows[0]));
}));
app.post('/api/inspection-tasks', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.title, { required: true, max: 200, label: 'title' })
        || validateString(b.assetCode, { max: 120, pattern: SAFE_CODE_RE, label: 'assetCode' })
        || validateString(b.status, { max: 30, pattern: SAFE_CODE_RE, label: 'status' })
        || validateString(b.assignedTo, { max: 80, label: 'assignedTo' });
    if (err) return badRequest(res, err);
    const id = genId('it');
    const { rows } = await q(`
        INSERT INTO inspection_tasks (id, task_code, title, asset_code, status, assigned_to, due_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *
    `, [id, b.taskCode || `IT-${id.split('-').pop()}`, b.title, b.assetCode || null, b.status || 'PLANNED', b.assignedTo || null, b.dueAt || null]);
    res.status(201).json(inspectionTaskRow(rows[0]));
}));
app.patch('/api/inspection-tasks/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const b = req.body || {};
    const fields = []; const params = [];
    const set = (col, val) => { params.push(val); fields.push(`${col}=$${params.length}`); };
    if (b.title !== undefined) { const e = validateString(b.title, { required: true, max: 200, label: 'title' }); if (e) return badRequest(res, e); set('title', b.title); }
    if (b.taskCode !== undefined) set('task_code', b.taskCode);
    if (b.assetCode !== undefined) set('asset_code', b.assetCode);
    if (b.status !== undefined) set('status', b.status);
    if (b.assignedTo !== undefined) set('assigned_to', b.assignedTo);
    if (b.dueAt !== undefined) set('due_at', b.dueAt);
    if (!fields.length) return badRequest(res, 'nothing_to_update');
    params.push(req.params.id);
    const { rows } = await q(`UPDATE inspection_tasks SET ${fields.join(', ')}, updated_at=NOW() WHERE id=$${params.length} RETURNING *`, params);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(inspectionTaskRow(rows[0]));
}));
app.delete('/api/inspection-tasks/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q('DELETE FROM inspection_tasks WHERE id=$1 RETURNING id', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true }); // inspection_reports.task_id ON DELETE SET NULL，保留报告历史
}));

// --- 巡检轨迹 ---
app.get('/api/inspector-tracks', wrap(async (req, res) => {
    const { limit, offset } = getPagination(req, { defaultLimit: 20, maxLimit: 200 });
    const where = []; const params = [];
    const add = (col, val) => { if (String(val || '').trim()) { params.push(`%${String(val).toLowerCase()}%`); where.push(`LOWER(${col}) LIKE $${params.length}`); } };
    add('route_code', req.query.routeCode); add('inspector_name', req.query.inspectorName);
    let baseSql = 'SELECT * FROM inspector_tracks';
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const sql = `${baseSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([countTotal(baseSql, params), q(sql, [...params, limit, offset])]);
    res.json({ items: rows.map(inspectorTrackRow), total, limit, offset });
}));
app.get('/api/inspector-tracks/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q('SELECT * FROM inspector_tracks WHERE id=$1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(inspectorTrackRow(rows[0]));
}));
app.post('/api/inspector-tracks', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.inspectorName, { max: 80, label: 'inspectorName' })
        || validateString(b.routeCode, { max: 80, pattern: SAFE_CODE_RE, label: 'routeCode' });
    if (err) return badRequest(res, err);
    const { rows } = await q(`
        INSERT INTO inspector_tracks (id, inspector_name, route_code, started_at, finished_at, points_count)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
    `, [genId('itrk'), b.inspectorName || null, b.routeCode || null, b.startedAt || null, b.finishedAt || null, Number.isFinite(Number(b.pointsCount)) ? Number(b.pointsCount) : 0]);
    res.status(201).json(inspectorTrackRow(rows[0]));
}));
app.patch('/api/inspector-tracks/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const b = req.body || {};
    const fields = []; const params = [];
    const set = (col, val) => { params.push(val); fields.push(`${col}=$${params.length}`); };
    if (b.inspectorName !== undefined) set('inspector_name', b.inspectorName);
    if (b.routeCode !== undefined) set('route_code', b.routeCode);
    if (b.startedAt !== undefined) set('started_at', b.startedAt);
    if (b.finishedAt !== undefined) set('finished_at', b.finishedAt);
    if (b.pointsCount !== undefined) set('points_count', Number.isFinite(Number(b.pointsCount)) ? Number(b.pointsCount) : 0);
    if (!fields.length) return badRequest(res, 'nothing_to_update');
    params.push(req.params.id);
    const { rows } = await q(`UPDATE inspector_tracks SET ${fields.join(', ')} WHERE id=$${params.length} RETURNING *`, params);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(inspectorTrackRow(rows[0]));
}));
app.delete('/api/inspector-tracks/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q('DELETE FROM inspector_tracks WHERE id=$1 RETURNING id', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true });
}));

// --- 巡检报告 ---
app.get('/api/inspection-reports', wrap(async (req, res) => {
    const { limit, offset } = getPagination(req, { defaultLimit: 20, maxLimit: 200 });
    const where = []; const params = [];
    if (req.query.taskId && String(req.query.taskId).trim()) { params.push(req.query.taskId); where.push(`task_id=$${params.length}`); }
    let baseSql = 'SELECT * FROM inspection_reports';
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const sql = `${baseSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([countTotal(baseSql, params), q(sql, [...params, limit, offset])]);
    res.json({ items: rows.map(inspectionReportRow), total, limit, offset });
}));
app.get('/api/inspection-reports/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q('SELECT * FROM inspection_reports WHERE id=$1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(inspectionReportRow(rows[0]));
}));
app.post('/api/inspection-reports', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.reportCode, { max: 80, pattern: SAFE_CODE_RE, label: 'reportCode' })
        || validateString(b.summary, { max: 1000, label: 'summary' });
    if (err) return badRequest(res, err);
    const id = genId('irpt');
    const { rows } = await q(`
        INSERT INTO inspection_reports (id, task_id, report_code, summary, score, generated_at)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
    `, [id, b.taskId || null, b.reportCode || `IRPT-${id.split('-').pop()}`, b.summary || null, Number.isFinite(Number(b.score)) ? Number(b.score) : null, b.generatedAt || null]);
    res.status(201).json(inspectionReportRow(rows[0]));
}));
app.patch('/api/inspection-reports/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const b = req.body || {};
    const fields = []; const params = [];
    const set = (col, val) => { params.push(val); fields.push(`${col}=$${params.length}`); };
    if (b.taskId !== undefined) set('task_id', b.taskId);
    if (b.reportCode !== undefined) set('report_code', b.reportCode);
    if (b.summary !== undefined) set('summary', b.summary);
    if (b.score !== undefined) set('score', Number.isFinite(Number(b.score)) ? Number(b.score) : null);
    if (b.generatedAt !== undefined) set('generated_at', b.generatedAt);
    if (!fields.length) return badRequest(res, 'nothing_to_update');
    params.push(req.params.id);
    const { rows } = await q(`UPDATE inspection_reports SET ${fields.join(', ')} WHERE id=$${params.length} RETURNING *`, params);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(inspectionReportRow(rows[0]));
}));
app.delete('/api/inspection-reports/:id', wrap(async (req, res) => {
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q('DELETE FROM inspection_reports WHERE id=$1 RETURNING id', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true });
}));

// ==========================================================================
// API · 通用 JSONB 实体 (app_entities) —— mock 长尾子系统批量 DB 化
// --------------------------------------------------------------------------
// 原 mock-api 的 ~40 个 O&M CRUD 子系统(告警规则/能耗优化/化学库存/...+资产子资源)
// 迁此统一表 (resource_type + data JSONB [+ parent_asset_code])。核心域(资产/遥测/
// 告警事件/工单/备件/巡检)仍为各自关系表；此处只承接长尾 O&M 实体。
// 契约与原 mock 一致: {id, ...body, createdAt, updatedAt}；list 返回 {items,total,limit,offset}，
// 任意 query key 做 data->>'key' ILIKE 模糊过滤(对齐 mockList)，按 created_at 倒序。
// 写操作由 requireRoles 就地 RBAC (OPS_UP / ADMIN_UP)。前端卡片零改动。
// ==========================================================================
const JSON_KEY_RE = /^[a-zA-Z0-9_]+$/;
const jsonEntityRow = (r) => r && { ...(r.data || {}), id: r.id, createdAt: r.created_at, updatedAt: r.updated_at };
function requireRoles(req, res, roles) {
    if (!req.user || !roles.includes(req.user.role)) {
        res.status(403).json({ error: 'forbidden', message: '权限不足' });
        return false;
    }
    return true;
}

// 顶层资源 CRUD 工厂
function registerJsonCrud(basePath, type, prefix, roles) {
    const COLS = 'id, data, created_at, updated_at';
    app.get(basePath, wrap(async (req, res) => {
        const { limit, offset } = getPagination(req, { defaultLimit: 20, maxLimit: 200 });
        const where = ['resource_type = $1']; const params = [type];
        for (const [key, val] of Object.entries(req.query)) {
            if (key === 'limit' || key === 'offset' || !JSON_KEY_RE.test(key)) continue;
            const v = String(val || '');
            if (!v) continue;
            params.push(`%${v}%`);
            where.push(`data->>'${key}' ILIKE $${params.length}`);
        }
        let baseSql = `SELECT ${COLS} FROM app_entities`;
        if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
        const sql = `${baseSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
        const [total, { rows }] = await Promise.all([countTotal(baseSql, params), q(sql, [...params, limit, offset])]);
        res.json({ items: rows.map(jsonEntityRow), total, limit, offset });
    }));
    app.get(`${basePath}/:id`, wrap(async (req, res) => {
        const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
        if (err) return badRequest(res, err);
        const { rows } = await q(`SELECT ${COLS} FROM app_entities WHERE resource_type=$1 AND id=$2`, [type, req.params.id]);
        if (!rows[0]) return res.status(404).json({ error: 'not_found' });
        res.json(jsonEntityRow(rows[0]));
    }));
    app.post(basePath, wrap(async (req, res) => {
        if (!requireRoles(req, res, roles)) return;
        const data = req.body && typeof req.body === 'object' ? req.body : {};
        const { rows } = await q(
            `INSERT INTO app_entities (id, resource_type, data) VALUES ($1,$2,$3::jsonb) RETURNING ${COLS}`,
            [genId(prefix), type, JSON.stringify(data)]
        );
        res.status(201).json(jsonEntityRow(rows[0]));
    }));
    app.patch(`${basePath}/:id`, wrap(async (req, res) => {
        if (!requireRoles(req, res, roles)) return;
        const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
        if (err) return badRequest(res, err);
        const patch = req.body && typeof req.body === 'object' ? req.body : {};
        const { rows } = await q(
            `UPDATE app_entities SET data = data || $1::jsonb, updated_at = NOW() WHERE resource_type=$2 AND id=$3 RETURNING ${COLS}`,
            [JSON.stringify(patch), type, req.params.id]
        );
        if (!rows[0]) return res.status(404).json({ error: 'not_found' });
        res.json(jsonEntityRow(rows[0]));
    }));
    app.delete(`${basePath}/:id`, wrap(async (req, res) => {
        if (!requireRoles(req, res, roles)) return;
        const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
        if (err) return badRequest(res, err);
        const { rows } = await q('DELETE FROM app_entities WHERE resource_type=$1 AND id=$2 RETURNING id', [type, req.params.id]);
        if (!rows[0]) return res.status(404).json({ error: 'not_found' });
        res.json({ ok: true });
    }));
}

// 资产子资源 CRUD 工厂 (嵌套 /api/assets/:assetCode/<suffix>，按 parent_asset_code 过滤)
function registerJsonAssetSub(suffix, type, prefix, roles) {
    const base = `/api/assets/:assetCode/${suffix}`;
    const COLS = 'id, data, created_at, updated_at';
    app.get(base, wrap(async (req, res) => {
        const { limit, offset } = getPagination(req, { defaultLimit: 20, maxLimit: 200 });
        const where = ['resource_type = $1', 'parent_asset_code = $2']; const params = [type, req.params.assetCode];
        for (const [key, val] of Object.entries(req.query)) {
            if (key === 'limit' || key === 'offset' || !JSON_KEY_RE.test(key)) continue;
            const v = String(val || '');
            if (!v) continue;
            params.push(`%${v}%`);
            where.push(`data->>'${key}' ILIKE $${params.length}`);
        }
        const baseSql = `SELECT ${COLS} FROM app_entities WHERE ` + where.join(' AND ');
        const sql = `${baseSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
        const [total, { rows }] = await Promise.all([countTotal(baseSql, params), q(sql, [...params, limit, offset])]);
        res.json({ items: rows.map(jsonEntityRow), total, limit, offset });
    }));
    app.get(`${base}/:id`, wrap(async (req, res) => {
        const { rows } = await q(`SELECT ${COLS} FROM app_entities WHERE resource_type=$1 AND parent_asset_code=$2 AND id=$3`, [type, req.params.assetCode, req.params.id]);
        if (!rows[0]) return res.status(404).json({ error: 'not_found' });
        res.json(jsonEntityRow(rows[0]));
    }));
    app.post(base, wrap(async (req, res) => {
        if (!requireRoles(req, res, roles)) return;
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const data = { ...body, assetCode: req.params.assetCode };
        const { rows } = await q(
            `INSERT INTO app_entities (id, resource_type, parent_asset_code, data) VALUES ($1,$2,$3,$4::jsonb) RETURNING ${COLS}`,
            [genId(prefix), type, req.params.assetCode, JSON.stringify(data)]
        );
        res.status(201).json(jsonEntityRow(rows[0]));
    }));
    app.patch(`${base}/:id`, wrap(async (req, res) => {
        if (!requireRoles(req, res, roles)) return;
        const patch = req.body && typeof req.body === 'object' ? req.body : {};
        const { rows } = await q(
            `UPDATE app_entities SET data = data || $1::jsonb, updated_at = NOW() WHERE resource_type=$2 AND parent_asset_code=$3 AND id=$4 RETURNING ${COLS}`,
            [JSON.stringify(patch), type, req.params.assetCode, req.params.id]
        );
        if (!rows[0]) return res.status(404).json({ error: 'not_found' });
        res.json(jsonEntityRow(rows[0]));
    }));
    app.delete(`${base}/:id`, wrap(async (req, res) => {
        if (!requireRoles(req, res, roles)) return;
        const { rows } = await q('DELETE FROM app_entities WHERE resource_type=$1 AND parent_asset_code=$2 AND id=$3 RETURNING id', [type, req.params.assetCode, req.params.id]);
        if (!rows[0]) return res.status(404).json({ error: 'not_found' });
        res.json({ ok: true });
    }));
}

// --- 注册：长尾 O&M 子系统 (DB-backed JSONB；契约同原 mock) ---
// 3. 告警增强
registerJsonCrud('/api/alarm-rules', 'alarm_rules', 'ar', OPS_UP);
registerJsonCrud('/api/alarm-notifications', 'alarm_notifications', 'an', OPS_UP);
registerJsonCrud('/api/predictive-warnings', 'predictive_warnings', 'pw', OPS_UP);
// 4. 工艺监测
registerJsonCrud('/api/process-point-tags', 'process_point_tags', 'ppt', OPS_UP);
registerJsonCrud('/api/trend-groups', 'trend_groups', 'tg', OPS_UP);
registerJsonCrud('/api/operation-tickets', 'operation_tickets', 'ot', OPS_UP);
registerJsonCrud('/api/process-boards', 'process_boards', 'pb', OPS_UP);
// 5. 能耗与碳
registerJsonCrud('/api/carbon-emissions', 'carbon_emissions', 'ce', OPS_UP);
registerJsonCrud('/api/energy-optimization', 'energy_optimization', 'eo', OPS_UP);
registerJsonCrud('/api/energy-benchmarks', 'energy_benchmarks', 'eb', OPS_UP);
// 6. 安全与应急
registerJsonCrud('/api/gas-monitor-points', 'gas_monitor_points', 'gmp', OPS_UP);
registerJsonCrud('/api/fire-facilities', 'fire_facilities', 'ff', OPS_UP);
registerJsonCrud('/api/emergency-plans', 'emergency_plans', 'ep', OPS_UP);
registerJsonCrud('/api/personnel-positions', 'personnel_positions', 'pp', OPS_UP);
registerJsonCrud('/api/evacuation-routes', 'evacuation_routes', 'er', OPS_UP);
// 7. 地下管网
registerJsonCrud('/api/pipe-segments', 'pipe_segments', 'ps', OPS_UP);
registerJsonCrud('/api/manholes', 'manholes', 'mh', OPS_UP);
registerJsonCrud('/api/cctv-inspections', 'cctv_inspections', 'cctv', OPS_UP);
// 8. 视频与 AI
registerJsonCrud('/api/video-recordings', 'video_recordings', 'vr', OPS_UP);
registerJsonCrud('/api/ai-behavior-events', 'ai_behavior_events', 'aibe', OPS_UP);
registerJsonCrud('/api/camera-presets', 'camera_presets', 'cp', OPS_UP);
// 10. 工单增强
registerJsonCrud('/api/preventive-maintenance', 'preventive_maintenance', 'pm', OPS_UP);
registerJsonCrud('/api/workorder-kpis', 'workorder_kpis', 'wkpi', OPS_UP);
registerJsonCrud('/api/knowledge-articles', 'knowledge_articles', 'ka', OPS_UP);
// 11. 分析
registerJsonCrud('/api/custom-dashboards', 'custom_dashboards', 'cdb', OPS_UP);
registerJsonCrud('/api/correlation-analyses', 'correlation_analyses', 'ca', OPS_UP);
registerJsonCrud('/api/process-simulations', 'process_simulations', 'psim', OPS_UP);
registerJsonCrud('/api/data-exports', 'data_exports', 'de', OPS_UP);
// 12. 系统治理 (管理类写操作收紧 ADMIN_UP)
registerJsonCrud('/api/system-dictionaries', 'system_dictionaries', 'sd', ADMIN_UP);
registerJsonCrud('/api/role-permissions', 'role_permissions', 'rp', ADMIN_UP);
registerJsonCrud('/api/bim-mappings', 'bim_mappings', 'bim', ADMIN_UP);
registerJsonCrud('/api/sso-providers', 'sso_providers', 'sso', ADMIN_UP);
// 13. 实验室 / 质量
registerJsonCrud('/api/lab-records', 'lab_records', 'lr', OPS_UP);
registerJsonCrud('/api/instrument-calibrations', 'instrument_calibrations', 'ic', OPS_UP);
registerJsonCrud('/api/regulatory-reports', 'regulatory_reports', 'rr', OPS_UP);
// 14. 加药 / 化学
registerJsonCrud('/api/dosing-stations', 'dosing_stations', 'ds', OPS_UP);
registerJsonCrud('/api/chemical-inventory', 'chemical_inventory', 'ci', OPS_UP);
registerJsonCrud('/api/chemical-consumption', 'chemical_consumption', 'cc', OPS_UP);

// 资产子资源 (ADMIN_UP)
registerJsonAssetSub('health', 'asset_health', 'ah', ADMIN_UP);
registerJsonAssetSub('history', 'asset_history', 'aev', ADMIN_UP);
registerJsonAssetSub('documents', 'asset_documents', 'adoc', ADMIN_UP);
registerJsonAssetSub('value', 'asset_value', 'aval', ADMIN_UP);
registerJsonAssetSub('rfid', 'asset_rfid', 'arfid', ADMIN_UP);

// 告警规则测试 (DB-backed；原 mock /api/alarm-rules/:id/test)
app.post('/api/alarm-rules/:id/test', wrap(async (req, res) => {
    if (!requireRoles(req, res, OPS_UP)) return;
    const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
    if (err) return badRequest(res, err);
    const { rows } = await q("SELECT data->>'threshold' AS threshold FROM app_entities WHERE resource_type='alarm_rules' AND id=$1", [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    const t = Number(rows[0].threshold);
    const threshold = Number.isFinite(t) ? t : 0;
    const testValue = req.body && req.body.testValue !== undefined ? Number(req.body.testValue) : threshold;
    res.json({ ruleId: req.params.id, testValue, threshold, triggered: Number.isFinite(testValue) && testValue >= threshold, evaluatedAt: new Date().toISOString(), message: 'Rule evaluation completed' });
}));

// ==========================================================================
// API · 安全与应急
// ==========================================================================
app.get('/api/safety-fences', wrap(async (req, res) => {
    const { rows } = await q(`
        SELECT f.*, s.site_code FROM safety_fences f JOIN sites s ON s.id = f.site_id ORDER BY f.name
    `);
    res.json({ items: rows });
}));

app.post('/api/safety-fences', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.name, { required: true, max: 200, label: 'name' })
        || validateString(b.fenceType, { max: 40, pattern: SAFE_CODE_RE, label: 'fenceType' })
        || validateString(b.siteCode, { max: 80, pattern: SAFE_CODE_RE, label: 'siteCode' });
    if (err) return badRequest(res, err);
    const site = (await q('SELECT id FROM sites WHERE site_code = $1 OR id = $1', [b.siteCode || 'site-east-01'])).rows[0];
    if (!site) return res.status(400).json({ error: 'site_not_found' });
    const { rows } = await q(`
        INSERT INTO safety_fences (id, site_id, fence_code, name, fence_type, geometry, status, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
    `, [genId('sf'), site.id, b.fenceCode || genId('fence'), b.name, b.fenceType || 'electronic',
        JSON.stringify(b.geometry || b.boundary || {}), b.status || 'active', JSON.stringify(b.metadata || {})]);
    res.status(201).json(rows[0]);
}));

app.get('/api/safety-permits', wrap(async (req, res) => {
    const { rows } = await q(`
        SELECT p.*, s.site_code FROM safety_permits p JOIN sites s ON s.id = p.site_id ORDER BY p.valid_to DESC
    `);
    res.json({ items: rows });
}));

app.post('/api/safety-permits', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.title, { required: true, max: 200, label: 'title' })
        || validateString(b.permitType, { max: 40, pattern: SAFE_CODE_RE, label: 'permitType' })
        || validateString(b.workerName, { max: 120, label: 'workerName' })
        || validateString(b.siteCode, { max: 80, pattern: SAFE_CODE_RE, label: 'siteCode' });
    if (err) return badRequest(res, err);
    const site = (await q('SELECT id FROM sites WHERE site_code = $1 OR id = $1', [b.siteCode || 'site-east-01'])).rows[0];
    if (!site) return res.status(400).json({ error: 'site_not_found' });
    const { rows } = await q(`
        INSERT INTO safety_permits (id, permit_code, site_id, permit_type, asset_code, worker_name, supervisor, status, valid_from, valid_to, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *
    `, [genId('sp'), b.permitCode || genId('permit'), site.id, b.permitType || 'hot-work', b.assetCode || null,
        b.workerName || b.holder || null, b.supervisor || null, b.status || 'OPEN',
        b.validFrom ? new Date(b.validFrom).toISOString() : null,
        b.validUntil ? new Date(b.validUntil).toISOString() : null,
        JSON.stringify(b.metadata || {})]);
    res.status(201).json(rows[0]);
}));

app.patch('/api/safety-permits/:id', wrap(async (req, res) => {
    const b = req.body || {};
    const fields = []; const params = [];
    const set = (col, val) => { params.push(val); fields.push(`${col}=$${params.length}`); };
    if (b.status !== undefined) set('status', b.status);
    if (b.validTo !== undefined) set('valid_to', b.validTo ? new Date(b.validTo).toISOString() : null);
    if (b.validUntil !== undefined) set('valid_to', b.validUntil ? new Date(b.validUntil).toISOString() : null);
    if (!fields.length) return badRequest(res, 'nothing_to_update');
    params.push(req.params.id);
    const { rows } = await q(`UPDATE safety_permits SET ${fields.join(', ')}, updated_at=NOW() WHERE id=$${params.length} RETURNING *`, params);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(rows[0]);
}));

// ==========================================================================
// API · 视频与 AI 识别（默认接入萤石/RTSP 占位，后期替换真实地址）
// ==========================================================================
app.get('/api/camera-assets', wrap(async (req, res) => {
    const { rows } = await q(`
        SELECT c.*, s.site_code FROM camera_assets c JOIN sites s ON s.id = c.site_id ORDER BY c.name
    `);
    res.json({ items: rows });
}));

app.post('/api/camera-assets', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.name, { required: true, max: 200, label: 'name' })
        || validateString(b.assetCode, { required: true, max: 120, pattern: SAFE_CODE_RE, label: 'assetCode' })
        || validateString(b.streamUrl, { max: 1000, label: 'streamUrl' })
        || validateString(b.vendor, { max: 40, label: 'vendor' })
        || validateString(b.siteCode, { max: 80, pattern: SAFE_CODE_RE, label: 'siteCode' });
    if (err) return badRequest(res, err);
    const site = (await q('SELECT id FROM sites WHERE site_code = $1 OR id = $1', [b.siteCode || 'site-east-01'])).rows[0];
    if (!site) return res.status(400).json({ error: 'site_not_found' });
    const { rows } = await q(`
        INSERT INTO camera_assets (id, site_id, asset_code, name, stream_url, ai_enabled, ai_models, status, location, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *
    `, [genId('cam'), site.id, b.assetCode, b.name, b.streamUrl || null, !!b.aiEnabled,
        JSON.stringify(b.aiModels || b.capabilities || ['helmet']), b.status || 'online',
        JSON.stringify(b.location || {}), JSON.stringify(b.metadata || {})]);
    res.status(201).json(rows[0]);
}));

app.get('/api/camera-assets/:id/stream', wrap(async (req, res) => {
    const cam = (await q('SELECT * FROM camera_assets WHERE id = $1', [req.params.id])).rows[0];
    if (!cam) return res.status(404).json({ error: 'not_found' });
    res.json({
        id: cam.id,
        name: cam.name,
        streamUrl: cam.stream_url,
        mode: 'placeholder',
        note: '现场部署时替换为萤石/RTSP/HLS 真实流地址',
        playbackUrl: null,
        webrtcUrl: null,
    });
}));

app.post('/api/camera-assets/:id/snapshots', wrap(async (req, res) => {
    const cam = (await q('SELECT * FROM camera_assets WHERE id = $1', [req.params.id])).rows[0];
    if (!cam) return res.status(404).json({ error: 'not_found' });
    const b = req.body || {};
    const { rows } = await q(`
        INSERT INTO ai_events (id, camera_asset_code, event_type, confidence, snapshot_url, status, metadata)
        VALUES ($1,$2,$3,$4,$5,'OPEN',$6) RETURNING *
    `, [genId('aie'), cam.asset_code, b.eventType || 'manual_snapshot', b.confidence ?? null,
        b.snapshotUrl || null, JSON.stringify({ source: 'manual', note: '现场部署时接入真实 AI 推理结果' })]);
    res.status(201).json(rows[0]);
}));

app.get('/api/ai-events', wrap(async (req, res) => {
    const { limit, offset } = getPagination(req, { defaultLimit: 100, maxLimit: 1000 });
    const where = []; const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (req.query.assetCode) add('camera_asset_code', req.query.assetCode);
    if (req.query.eventType) add('event_type', req.query.eventType);
    let baseSql = 'SELECT * FROM ai_events';
    if (where.length) baseSql += ' WHERE ' + where.join(' AND ');
    const sql = `${baseSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const [total, { rows }] = await Promise.all([countTotal(baseSql, params), q(sql, [...params, limit, offset])]);
    res.json({ items: rows, total, limit, offset });
}));

// ==========================================================================
// API · SCADA 适配登记
// ==========================================================================
app.get('/api/scada-adapters', wrap(async (req, res) => {
    const { rows } = await q(`
        SELECT a.*, s.site_code FROM scada_adapters a JOIN sites s ON s.id = a.site_id ORDER BY a.name
    `);
    res.json({ items: rows });
}));

app.post('/api/scada-adapters', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.adapterName, { required: true, max: 200, label: 'adapterName' })
        || validateString(b.systemCode, { required: true, max: 40, pattern: SAFE_CODE_RE, label: 'systemCode' })
        || validateString(b.protocol, { max: 40, pattern: SAFE_CODE_RE, label: 'protocol' })
        || validateString(b.endpointUrl, { max: 500, label: 'endpointUrl' })
        || validateString(b.siteCode, { max: 80, pattern: SAFE_CODE_RE, label: 'siteCode' });
    if (err) return badRequest(res, err);
    const site = (await q('SELECT id FROM sites WHERE site_code = $1 OR id = $1', [b.siteCode || 'site-east-01'])).rows[0];
    if (!site) return res.status(400).json({ error: 'site_not_found' });
    const { rows } = await q(`
        INSERT INTO scada_adapters (id, site_id, name, protocol, endpoint, config, status, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
    `, [genId('sca'), site.id, b.adapterName, b.protocol || 'modbus-tcp', b.endpointUrl || b.endpoint || null,
        JSON.stringify({ authConfig: b.authConfig || {}, topicMapping: b.topicMapping || [], pollIntervalMs: b.pollIntervalMs || 1000 }),
        b.status || 'unknown', JSON.stringify(b.metadata || {})]);
    res.status(201).json(rows[0]);
}));

app.patch('/api/scada-adapters/:id', wrap(async (req, res) => {
    const b = req.body || {};
    const fields = []; const params = [];
    const set = (col, val) => { params.push(val); fields.push(`${col}=$${params.length}`); };
    if (b.adapterName !== undefined) set('name', b.adapterName);
    if (b.protocol !== undefined) set('protocol', b.protocol);
    if (b.endpointUrl !== undefined || b.endpoint !== undefined) set('endpoint', b.endpointUrl || b.endpoint);
    if (b.status !== undefined) set('status', b.status);
    if (b.topicMapping !== undefined || b.authConfig !== undefined || b.pollIntervalMs !== undefined) {
        const current = (await q('SELECT config FROM scada_adapters WHERE id = $1', [req.params.id])).rows[0]?.config || {};
        set('config', JSON.stringify({
            authConfig: b.authConfig !== undefined ? b.authConfig : current.authConfig,
            topicMapping: b.topicMapping !== undefined ? b.topicMapping : current.topicMapping,
            pollIntervalMs: b.pollIntervalMs !== undefined ? b.pollIntervalMs : current.pollIntervalMs,
        }));
    }
    if (b.metadata !== undefined) set('metadata', JSON.stringify(b.metadata));
    if (!fields.length) return badRequest(res, 'nothing_to_update');
    params.push(req.params.id);
    const { rows } = await q(`UPDATE scada_adapters SET ${fields.join(', ')}, updated_at=NOW() WHERE id=$${params.length} RETURNING *`, params);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(rows[0]);
}));

// ==========================================================================
// API · 3D 视角预设与标注
// ==========================================================================
app.get('/api/view-presets', wrap(async (req, res) => {
    const { role, siteCode } = req.query;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (role) add('role', role);
    if (siteCode) add('site_code', siteCode);
    let sql = 'SELECT * FROM view_presets';
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    sql += ' ORDER BY name';
    const { rows } = await q(sql, params);
    res.json({ items: rows });
}));

app.post('/api/view-presets', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.name, { required: true, max: 120, pattern: SAFE_NAME_RE, label: 'name' })
        || validateString(b.role, { max: 40, pattern: SAFE_CODE_RE, label: 'role' })
        || validateString(b.siteCode, { max: 80, pattern: SAFE_CODE_RE, label: 'siteCode' });
    if (err) return badRequest(res, err);
    const { rows } = await q(`
        INSERT INTO view_presets (id, name, role, site_code, camera_position, target, fov, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
    `, [genId('vp'), b.name, b.role || null, b.siteCode || null, JSON.stringify(b.cameraPosition || {}),
        JSON.stringify(b.target || {}), b.fov || 60, JSON.stringify(b.metadata || {})]);
    res.status(201).json(rows[0]);
}));

app.get('/api/scene-annotations', wrap(async (req, res) => {
    const { assetCode, resolved } = req.query;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (assetCode) add('asset_code', assetCode);
    if (resolved !== undefined) { params.push(resolved === 'true'); where.push('resolved = $' + params.length); }
    let sql = 'SELECT * FROM scene_annotations';
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    sql += ' ORDER BY created_at DESC';
    const { rows } = await q(sql, params);
    res.json({ items: rows });
}));

app.post('/api/scene-annotations', wrap(async (req, res) => {
    const b = req.body || {};
    const err = validateString(b.assetCode, { max: 120, pattern: SAFE_CODE_RE, label: 'assetCode' })
        || validateString(b.text, { required: true, max: 1000, label: 'text' })
        || validateString(b.author, { max: 80, label: 'author' });
    if (err) return badRequest(res, err);
    const { rows } = await q(`
        INSERT INTO scene_annotations (id, asset_code, author, text, position, color)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
    `, [genId('ann'), b.assetCode || null, b.author || req.user?.username || null, b.text,
        JSON.stringify(b.position || {}), b.color || '#f2c66d']);
    res.status(201).json(rows[0]);
}));

app.patch('/api/scene-annotations/:id', wrap(async (req, res) => {
    const b = req.body || {};
    const { rows } = await q(`
        UPDATE scene_annotations SET resolved = COALESCE($1, resolved), text = COALESCE($2, text), updated_at = NOW()
        WHERE id = $3 RETURNING *
    `, [b.resolved !== undefined ? b.resolved : null, b.text || null, req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(rows[0]);
}));

// mock-api (内存假数据) 仅在非生产 或 显式 ENABLE_MOCK_API=1 时挂载。
// 生产默认关闭：未实现的 O&M 子系统应诚实 404，而非返回内存假数据冒充真实。
if (process.env.NODE_ENV !== 'production' || process.env.ENABLE_MOCK_API === '1') {
    registerMockApi(app, { wrap, getPagination, badRequest, validateString, genId, SAFE_ID_RE });
    console.log(`[MOCK] mock-api 已挂载（${process.env.NODE_ENV === 'production' ? 'ENABLE_MOCK_API=1 强制开启' : '非生产环境'}）；未实现子系统返回 demo 数据。`);
} else {
    console.log('[MOCK] mock-api 已在生产环境禁用（默认）；未实现子系统将 404。如需开启设 ENABLE_MOCK_API=1。');
}

// 未知接口返回 JSON 404，而不是落到 SPA 首页
app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

app.get('*', (req, res) => {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(webDist, 'index.html'));
});

// ==========================================================================
// 启动与优雅退出
// ==========================================================================
async function start() {
    for (let attempt = 1; attempt <= 10; attempt++) {
        try {
            await q('SELECT 1');
            console.log('[DB] Connected successfully.');
            break;
        } catch (err) {
            if (attempt === 10) {
                console.error('[DB] Connection failed:', err.message);
                process.exit(1);
            }
            console.warn(`[DB] Connection attempt ${attempt}/10 failed: ${err.message}, retrying in 2s...`);
            await new Promise((res) => setTimeout(res, 2000));
        }
    }
    await applySchema();
    await seedUsers();
    // 顺序不可调换：先有模型与资产树，再有 MQTT 账号与阈值，最后才连接收数，
    // 否则启动瞬间的消息会把园区设备建到"未分配"下，或因账号未创建被 EMQX 拒绝。
    await initPlant();
    const mqttUsersOk = await ensureMqttUsers();
    if (!mqttUsersOk) {
        console.warn('[MQTT] 初始化 MQTT 用户未完全成功，将在重连期间自动重试并同步凭证');
    }
    await refreshThresholdCache();
    connectMqtt();
    startRetention(pool, Number(process.env.TELEMETRY_RETENTION_HOURS || 0));
    if (PERSIST_MS > 0) console.log(`[INGEST] 落库节流：每个资产指标每 ${PERSIST_MS}ms 最多一条 (实时缓存/告警仍逐条处理)`);
    refreshTelemetryCount();
    setInterval(refreshThresholdCache, 60_000).unref();
    httpServer.listen(PORT, () => {
        console.log(`[Server] Listening on port ${PORT}`);
        console.log(`[WS] Telemetry relay at ws://localhost:${PORT}/ws/telemetry`);
    });
}
start();

async function shutdown() {
    console.log('\n[Server] Shutting down gracefully...');
    isShuttingDown = true;
    clearMqttFallbackTimer();
    if (mqttClient) mqttClient.end(true);
    await batchIngestor.close();
    pool.end(() => {
        console.log('[Server] Closed DB pool, MQTT and batch ingestor. Exiting.');
        process.exit(0);
    });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
