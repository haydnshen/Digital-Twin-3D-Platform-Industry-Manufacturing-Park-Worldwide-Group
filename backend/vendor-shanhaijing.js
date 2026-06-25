// ==========================================================================
// 山海鲸 (Shanhaijing) 供应商集成 · 后端模块 (Phase A)
// --------------------------------------------------------------------------
// 职责：
//   1. 加载供应商运行端配置 (env 优先 > config/vendor-shanhaijing.local.json > 默认)。
//   2. 对外只暴露公开字段 (URL / origin / featureFlags)，绝不返回账号/密码/token。
//   3. 提供 iframe 关键消息审计接口 (DB 表存在则落库，否则回退结构化日志)。
//   4. 提供 readiness 字段与生产环境安全校验 (启用后必须配 origin，禁止 *)。
//
// 安全原则：
//   - 账号 / 密码 / token / SAML 证书只从环境变量读取，永不下发浏览器。
//   - 本地配置文件只放 URL / origin / projectId / featureFlags，不放任何凭证。
//   - postMessage 的 allowedOrigins 生产禁止 "*"，启用后不得为空。
//
// 仅 CommonJS：被 backend/server.js require，不直接启动服务。
// ==========================================================================
'use strict';

const fs = require('fs');
const path = require('path');

const VENDOR = 'shanhaijing';
const LOCAL_CONFIG_PATH = path.resolve(__dirname, '..', 'config', 'vendor-shanhaijing.local.json');

// 默认配置：全部关闭 / 空，保证未配置时不影响主系统。
const DEFAULT_CONFIG = Object.freeze({
    enabled: false,
    runtimeOrigin: '',
    runtimeUrl: '',
    editorOrigin: '',
    editorUrl: '',
    allowedOrigins: [],
    visitorMode: true,
    ssoMode: 'none',
    apiBaseUrl: '',
    projectId: '',
    // 仅服务端内存中可见，绝不进入公开配置接口：
    apiUsername: '',
    apiPassword: '',
    apiToken: '',
    featureFlags: {
        embedRuntime: true,
        embedEditor: false,
        useVendorDataManager: false,
        useVendorReports: true,
    },
});

// 本地配置文件允许的字段白名单（凭证类字段禁止来自文件，只能来自 env）。
const FILE_ALLOWED_KEYS = [
    'enabled', 'runtimeOrigin', 'runtimeUrl', 'editorOrigin', 'editorUrl',
    'allowedOrigins', 'visitorMode', 'ssoMode', 'apiBaseUrl', 'projectId', 'featureFlags',
];

let cachedConfig = null;
let auditTableAvailable = null; // null=未知, true/false=已探测

// --- 环境变量解析小工具 -------------------------------------------------
function readBoolEnv(name) {
    const v = process.env[name];
    if (v === undefined || v === '') return undefined;
    const s = String(v).toLowerCase();
    return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

function readListEnv(name) {
    const v = process.env[name];
    if (!v) return undefined;
    return String(v).split(',').map((s) => s.trim()).filter(Boolean);
}

// --- 配置加载 ------------------------------------------------------------
function loadVendorConfig({ force = false } = {}) {
    if (cachedConfig && !force) return cachedConfig;

    const config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));

    // 1) 可选本地配置文件 (URLs / origins / featureFlags；凭证只能来自 env)
    try {
        if (fs.existsSync(LOCAL_CONFIG_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(LOCAL_CONFIG_PATH, 'utf8'));
            for (const key of FILE_ALLOWED_KEYS) {
                if (parsed[key] !== undefined) config[key] = parsed[key];
            }
            if (parsed.featureFlags && typeof parsed.featureFlags === 'object' && !Array.isArray(parsed.featureFlags)) {
                config.featureFlags = { ...DEFAULT_CONFIG.featureFlags, ...parsed.featureFlags };
            }
        }
    } catch (err) {
        console.warn('[VENDOR] shanhaijing 本地配置解析失败，回退默认 + env：', err.message);
    }

    // 2) 环境变量覆盖 (凭证类字段永远只从 env 读取)
    const env = {
        enabled: readBoolEnv('SHANHAIJING_ENABLED'),
        runtimeUrl: process.env.SHANHAIJING_RUNTIME_URL,
        runtimeOrigin: process.env.SHANHAIJING_RUNTIME_ORIGIN,
        editorUrl: process.env.SHANHAIJING_EDITOR_URL,
        editorOrigin: process.env.SHANHAIJING_EDITOR_ORIGIN,
        apiBaseUrl: process.env.SHANHAIJING_API_BASE_URL,
        apiUsername: process.env.SHANHAIJING_API_USERNAME,
        apiPassword: process.env.SHANHAIJING_API_PASSWORD,
        apiToken: process.env.SHANHAIJING_API_TOKEN,
        allowedOrigins: readListEnv('SHANHAIJING_ALLOWED_ORIGINS'),
    };
    for (const [key, val] of Object.entries(env)) {
        if (val !== undefined) config[key] = val;
    }

    // 规范化
    config.enabled = config.enabled === true;
    config.allowedOrigins = Array.isArray(config.allowedOrigins)
        ? config.allowedOrigins.map((o) => String(o).trim()).filter(Boolean)
        : [];
    config.featureFlags = { ...DEFAULT_CONFIG.featureFlags, ...(config.featureFlags || {}) };

    cachedConfig = config;
    return config;
}

// --- 对外公开配置 (前端可读，无任何凭证) --------------------------------
function getPublicVendorConfig() {
    const c = loadVendorConfig();
    return {
        vendor: VENDOR,
        enabled: c.enabled,
        runtimeUrl: c.runtimeUrl || '',
        runtimeOrigin: c.runtimeOrigin || '',
        editorUrl: c.editorUrl || '',
        editorOrigin: c.editorOrigin || '',
        allowedOrigins: c.allowedOrigins.slice(),
        visitorMode: c.visitorMode !== false,
        ssoMode: c.ssoMode || 'none',
        projectId: c.projectId || '',
        featureFlags: { ...c.featureFlags },
        // 永不返回: apiUsername / apiPassword / apiToken / apiBaseUrl / SAML 证书
    };
}

// --- readiness 字段 -----------------------------------------------------
function getVendorReadiness() {
    try {
        const c = loadVendorConfig();
        const origins = Array.isArray(c.allowedOrigins) ? c.allowedOrigins : [];
        return {
            shanhaijingEnabled: c.enabled === true,
            shanhaijingRuntimeConfigured: Boolean(c.runtimeUrl) && /^https?:\/\//i.test(c.runtimeUrl),
            shanhaijingAllowedOriginsConfigured: origins.length > 0,
            shanhaijingUnsafeWildcardOrigin: origins.includes('*'),
        };
    } catch (err) {
        return {
            shanhaijingEnabled: false,
            shanhaijingRuntimeConfigured: false,
            shanhaijingAllowedOriginsConfigured: false,
            shanhaijingUnsafeWildcardOrigin: false,
            error: err.message,
        };
    }
}

// --- 生产环境校验 (仅在 enabled=true 时触发，默认关闭不阻塞) -------------
function validateProductionVendorConfig() {
    const errors = [];
    if (process.env.NODE_ENV !== 'production') return errors;
    const c = loadVendorConfig();
    if (!c.enabled) return errors;
    const origins = Array.isArray(c.allowedOrigins) ? c.allowedOrigins : [];
    if (origins.length === 0) {
        errors.push('SHANHAIJING 启用后必须配置非空 SHANHAIJING_ALLOWED_ORIGINS');
    }
    if (origins.includes('*')) {
        errors.push('SHANHAIJING 生产环境 allowedOrigins 不得包含 "*"');
    }
    if (!c.runtimeOrigin) {
        errors.push('SHANHAIJING 启用后必须配置 SHANHAIJING_RUNTIME_ORIGIN (postMessage targetOrigin)');
    }
    return errors;
}

// --- 输入清洗小工具 (审计接口用) ----------------------------------------
function sanitizeText(value, max = 80) {
    if (value === null || value === undefined) return '';
    return String(value).slice(0, max).replace(/[\r\n\t]/g, ' ').trim();
}

function sanitizeEnum(value, allowed, fallback) {
    return allowed.includes(value) ? value : fallback;
}

function sanitizePayload(payload) {
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        try {
            JSON.stringify(payload); // 拒绝循环引用
            return payload;
        } catch {
            return {};
        }
    }
    if (typeof payload === 'string') {
        return { message: payload.slice(0, 2000) };
    }
    return {};
}

function nowIso() {
    return new Date().toISOString();
}

// --- 路由注册 ------------------------------------------------------------
function registerVendorRoutes(app, { wrap, q } = {}) {
    // GET /api/vendor/shanhaijing/config —— 公开，仅返回前端可见字段，无凭证。
    app.get('/api/vendor/shanhaijing/config', wrap(async (req, res) => {
        res.json(getPublicVendorConfig());
    }));

    // POST /api/vendor/shanhaijing/message-audit —— 记录 iframe 关键消息。
    // 经 apiGuard 需登录；DB 表不存在时回退结构化日志，接口仍返回成功。
    app.post('/api/vendor/shanhaijing/message-audit', wrap(async (req, res) => {
        const body = req.body || {};
        const record = {
            direction: sanitizeEnum(body.direction, ['inbound', 'outbound'], 'inbound'),
            action: sanitizeText(body.action, 64),
            siteCode: sanitizeText(body.siteCode, 80),
            assetCode: sanitizeText(body.assetCode, 80),
            payload: sanitizePayload(body.payload),
            createdAt: nowIso(),
        };

        let persisted = false;
        if (auditTableAvailable !== false && typeof q === 'function') {
            try {
                await q(
                    `INSERT INTO vendor_message_audit
                        (vendor, direction, action, site_code, asset_code, payload_json, created_at)
                     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)`,
                    [VENDOR, record.direction, record.action, record.siteCode, record.assetCode,
                     JSON.stringify(record.payload || {}), record.createdAt]
                );
                persisted = true;
                auditTableAvailable = true;
            } catch (err) {
                auditTableAvailable = false; // 表缺失或不可写，后续直接走日志，避免每次告警
                console.warn('[VENDOR] message-audit 落库失败，回退日志：', err.message);
            }
        }

        if (!persisted) {
            console.log('[VENDOR][audit]', JSON.stringify({ ...record, persisted: false }));
        }

        res.status(201).json({ ok: true, persisted, vendor: VENDOR });
    }));
}

module.exports = {
    VENDOR,
    loadVendorConfig,
    getPublicVendorConfig,
    getVendorReadiness,
    validateProductionVendorConfig,
    registerVendorRoutes,
};
