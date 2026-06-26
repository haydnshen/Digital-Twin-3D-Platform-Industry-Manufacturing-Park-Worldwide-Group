// ==========================================================================
// 山海鲸 (Shanhaijing) 供应商集成 · 后端模块 (Phase A/B/C/D)
// --------------------------------------------------------------------------
// Phase A: 配置加载 / 公开配置接口 / 消息审计 / readiness / 生产校验
// Phase B: vendor_projects + vendor_asset_bindings 本地映射 CRUD (不调真实 API)
// Phase C: 供应商 API 代理骨架 (token 服务端缓存 / 超时 / origin 校验 / 默认 501)
// Phase D: editor-config (admin only) / SSO metadata+assertion 骨架 (不造假)
//
// 安全原则 (永不放宽)：
//   - 账号 / 密码 / token / SAML 证书只从环境变量读取，永不下发浏览器。
//   - 本地配置文件只放 URL / origin / projectId / featureFlags，不放任何凭证。
//   - postMessage 的 allowedOrigins 生产禁止 "*"，启用后不得为空。
//   - 远程供应商 API 默认不调用 (SHANHAIJING_ALLOW_REMOTE_CALLS=0)；代理默认关闭。
//   - token 缓存只在服务端内存，普通前端拿不到。
//
// 仅 CommonJS：被 backend/server.js require，不直接启动服务。
// ==========================================================================
'use strict';

const fs = require('fs');
const path = require('path');

const VENDOR = 'shanhaijing';
const LOCAL_CONFIG_PATH = path.resolve(__dirname, '..', 'config', 'vendor-shanhaijing.local.json');
const VENDOR_SCHEMA_PATH = path.resolve(__dirname, '..', 'db', 'migrations', 'vendor-shanhaijing.sql');

// RBAC：与 server.js 的 ADMIN_UP / OPS_UP 保持一致 (本项目无独立 studio 角色，admin 即 studio)
const STUDIO_ROLES = ['SUPER_ADMIN', 'ADMIN'];
const OPS_ROLES = ['SUPER_ADMIN', 'ADMIN', 'OPERATOR'];

// 输入校验正则
const SAFE_CODE_RE = /^[a-zA-Z0-9_\-]+$/;
const SAFE_ELEMENT_RE = /^[a-zA-Z0-9_\-:.]+$/;

// 默认配置：全部关闭 / 空，保证未配置时不影响主系统。
const DEFAULT_CONFIG = Object.freeze({
    enabled: false,
    runtimeOrigin: '',
    runtimeUrl: '',
    editorEnabled: false,
    editorOrigin: '',
    editorUrl: '',
    allowedOrigins: [],
    visitorMode: true,
    ssoMode: 'none',
    ssoEnabled: false,
    ssoIssuer: '',
    ssoEntryPoint: '',
    ssoCert: '',          // 仅服务端内存，绝不进入任何对外接口
    apiBaseUrl: '',
    projectId: '',
    projectProxyEnabled: false,
    allowRemoteCalls: false,
    tokenCacheTtl: 3000,  // 秒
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

// 本地配置文件允许的字段白名单（凭证/safety 类字段禁止来自文件，只能来自 env）。
const FILE_ALLOWED_KEYS = [
    'enabled', 'runtimeOrigin', 'runtimeUrl', 'editorEnabled', 'editorOrigin', 'editorUrl',
    'allowedOrigins', 'visitorMode', 'ssoMode', 'ssoEnabled', 'ssoIssuer', 'ssoEntryPoint',
    'apiBaseUrl', 'projectId', 'projectProxyEnabled', 'tokenCacheTtl', 'featureFlags',
];

let cachedConfig = null;
let auditTableAvailable = null; // null=未知, true/false=已探测

// --- Phase C: 服务端 token 缓存 (永不下发浏览器) -------------------------
const tokenCache = new Map(); // key: vendor -> { token, expiresAt }
function getCachedToken(v = VENDOR) {
    const entry = tokenCache.get(v);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
        tokenCache.delete(v);
        return null;
    }
    return entry.token || null;
}
function setCachedToken(token, ttlSec, v = VENDOR) {
    tokenCache.set(v, { token, expiresAt: Date.now() + Math.max(60, Number(ttlSec) || 3000) * 1000 });
}
function clearCachedToken(v = VENDOR) { tokenCache.delete(v); }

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

function readIntEnv(name) {
    const v = process.env[name];
    if (v === undefined || v === '') return undefined;
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : undefined;
}

// --- 配置加载 ------------------------------------------------------------
function loadVendorConfig({ force = false } = {}) {
    if (cachedConfig && !force) return cachedConfig;

    const config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));

    // 1) 可选本地配置文件 (URLs / origins / featureFlags；凭证/safety 只能来自 env)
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

    // 2) 环境变量覆盖 (凭证/safety 类字段永远只从 env 读取)
    const env = {
        enabled: readBoolEnv('SHANHAIJING_ENABLED'),
        runtimeUrl: process.env.SHANHAIJING_RUNTIME_URL,
        runtimeOrigin: process.env.SHANHAIJING_RUNTIME_ORIGIN,
        editorEnabled: readBoolEnv('SHANHAIJING_EDITOR_ENABLED'),
        editorUrl: process.env.SHANHAIJING_EDITOR_URL,
        editorOrigin: process.env.SHANHAIJING_EDITOR_ORIGIN,
        apiBaseUrl: process.env.SHANHAIJING_API_BASE_URL,
        apiUsername: process.env.SHANHAIJING_API_USERNAME,
        apiPassword: process.env.SHANHAIJING_API_PASSWORD,
        apiToken: process.env.SHANHAIJING_API_TOKEN,
        allowedOrigins: readListEnv('SHANHAIJING_ALLOWED_ORIGINS'),
        projectProxyEnabled: readBoolEnv('SHANHAIJING_PROJECT_PROXY_ENABLED'),
        allowRemoteCalls: readBoolEnv('SHANHAIJING_ALLOW_REMOTE_CALLS'),
        ssoEnabled: readBoolEnv('SHANHAIJING_SSO_ENABLED'),
        ssoIssuer: process.env.SHANHAIJING_SSO_ISSUER,
        ssoEntryPoint: process.env.SHANHAIJING_SSO_ENTRY_POINT,
        ssoCert: process.env.SHANHAIJING_SSO_CERT,
        tokenCacheTtl: readIntEnv('SHANHAIJING_TOKEN_CACHE_TTL_SECONDS'),
    };
    for (const [key, val] of Object.entries(env)) {
        if (val !== undefined) config[key] = val;
    }

    // 规范化
    config.enabled = config.enabled === true;
    config.editorEnabled = config.editorEnabled === true;
    config.projectProxyEnabled = config.projectProxyEnabled === true;
    config.allowRemoteCalls = config.allowRemoteCalls === true;
    config.ssoEnabled = config.ssoEnabled === true;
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
        editorEnabled: c.editorEnabled,
        editorUrl: c.editorUrl || '',
        editorOrigin: c.editorOrigin || '',
        allowedOrigins: c.allowedOrigins.slice(),
        visitorMode: c.visitorMode !== false,
        ssoMode: c.ssoMode || 'none',
        ssoEnabled: c.ssoEnabled,
        projectId: c.projectId || '',
        featureFlags: { ...c.featureFlags },
        // 永不返回: apiUsername / apiPassword / apiToken / apiBaseUrl / ssoCert / allowRemoteCalls / tokenCacheTtl
    };
}

// --- Phase D: 编辑端配置 (仅 admin/studio) ------------------------------
function getEditorConfig() {
    const c = loadVendorConfig();
    return {
        vendor: VENDOR,
        enabled: c.editorEnabled === true,
        editorUrl: c.editorUrl || '',
        editorOrigin: c.editorOrigin || '',
        ssoEnabled: c.ssoEnabled,
        ssoMode: c.ssoMode || 'none',
        featureFlags: { ...c.featureFlags },
        // 永不返回凭证 / SAML 证书
    };
}

// --- Phase D: SSO 元数据 (公开元数据，绝不返回证书) ---------------------
function getSsoMetadata() {
    const c = loadVendorConfig();
    const configured = Boolean(c.ssoEnabled && c.ssoEntryPoint && c.ssoIssuer);
    return {
        vendor: VENDOR,
        configured,
        mode: c.ssoMode || 'none',
        issuer: configured ? (c.ssoIssuer || '') : '',
        entryPoint: configured ? (c.ssoEntryPoint || '') : '',
        note: configured
            ? 'SSO 已配置基本元数据；真实 SAML 断言校验需人工接入 IdP 证书。'
            : 'SSO 未配置。需人工配置 SHANHAIJING_SSO_ISSUER / _ENTRY_POINT / _CERT，证书不得写入仓库。',
    };
}

// --- readiness 字段 -----------------------------------------------------
function isValidHttpUrl(u) {
    return Boolean(u) && /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(u);
}

function apiConfigured(c) {
    return Boolean(c.apiBaseUrl) && isValidHttpUrl(c.apiBaseUrl)
        && (Boolean(c.apiToken) || (Boolean(c.apiUsername) && Boolean(c.apiPassword)));
}

function getVendorReadiness() {
    try {
        const c = loadVendorConfig();
        const origins = Array.isArray(c.allowedOrigins) ? c.allowedOrigins : [];
        const apiOk = apiConfigured(c);
        return {
            // Phase A
            shanhaijingEnabled: c.enabled === true,
            shanhaijingRuntimeConfigured: Boolean(c.runtimeUrl) && isValidHttpUrl(c.runtimeUrl),
            shanhaijingAllowedOriginsConfigured: origins.length > 0,
            shanhaijingUnsafeWildcardOrigin: origins.includes('*'),
            // Phase C
            shanhaijingApiConfigured: apiOk,
            shanhaijingProjectProxyEnabled: c.projectProxyEnabled === true,
            shanhaijingTokenMode: apiOk ? 'server-side-cache' : 'none',
            shanhaijingRemoteApiSafe: !c.allowRemoteCalls || (apiOk && isValidHttpUrl(c.apiBaseUrl)),
            // Phase D
            shanhaijingEditorConfigured: c.editorEnabled === true && isValidHttpUrl(c.editorUrl) && Boolean(c.editorOrigin),
        };
    } catch (err) {
        return {
            shanhaijingEnabled: false, shanhaijingRuntimeConfigured: false,
            shanhaijingAllowedOriginsConfigured: false, shanhaijingUnsafeWildcardOrigin: false,
            shanhaijingApiConfigured: false, shanhaijingProjectProxyEnabled: false,
            shanhaijingTokenMode: 'none', shanhaijingRemoteApiSafe: true,
            shanhaijingEditorConfigured: false, error: err.message,
        };
    }
}

// --- 生产环境校验 (仅在启用对应能力时触发，默认全关不阻塞) ---------------
function validateProductionVendorConfig() {
    const errors = [];
    if (process.env.NODE_ENV !== 'production') return errors;
    const c = loadVendorConfig();
    const origins = Array.isArray(c.allowedOrigins) ? c.allowedOrigins : [];

    if (c.enabled) {
        if (origins.length === 0) errors.push('SHANHAIJING 启用后必须配置非空 SHANHAIJING_ALLOWED_ORIGINS');
        if (origins.includes('*')) errors.push('SHANHAIJING 生产环境 allowedOrigins 不得包含 "*"');
        if (!c.runtimeOrigin) errors.push('SHANHAIJING 启用后必须配置 SHANHAIJING_RUNTIME_ORIGIN (postMessage targetOrigin)');
    }
    if (c.editorEnabled) {
        if (!isValidHttpUrl(c.editorUrl)) errors.push('SHANHAIJING_EDITOR_ENABLED=1 时 EDITOR_URL 必须为有效 http(s) 地址');
        if (!c.editorOrigin) errors.push('SHANHAIJING_EDITOR_ENABLED=1 时必须配置 EDITOR_ORIGIN');
    }
    if (c.ssoEnabled) {
        if (!c.ssoEntryPoint || !c.ssoIssuer) errors.push('SHANHAIJING_SSO_ENABLED=1 时必须配置 SSO_ISSUER 与 SSO_ENTRY_POINT');
        if (!c.ssoCert) errors.push('SHANHAIJING_SSO_ENABLED=1 时必须配置 SSO_CERT (环境变量，不入库)');
    }
    if (c.projectProxyEnabled && c.allowRemoteCalls && !apiConfigured(c)) {
        errors.push('SHANHAIJING 项目代理开启远程调用时必须配置 API_BASE_URL + TOKEN 或 USERNAME/PASSWORD');
    }
    return errors;
}

// --- schema 迁移 (启动时执行，幂等) -------------------------------------
let schemaApplied = false;
async function ensureVendorSchema(q) {
    if (schemaApplied) return true;
    try {
        const sql = fs.readFileSync(VENDOR_SCHEMA_PATH, 'utf8');
        await q(sql);
        schemaApplied = true;
        auditTableAvailable = true; // 表已就绪
        console.log('[VENDOR] shanhaijing schema applied from', path.basename(VENDOR_SCHEMA_PATH));
        return true;
    } catch (err) {
        console.warn('[VENDOR] shanhaijing schema 应用失败，绑定/审计接口将回退日志：', err.message);
        return false;
    }
}

// --- 输入清洗小工具 -----------------------------------------------------
function sanitizeText(value, max = 80) {
    if (value === null || value === undefined) return '';
    return String(value).slice(0, max).replace(/[\r\n\t]/g, ' ').trim();
}

function sanitizeEnum(value, allowed, fallback) {
    return allowed.includes(value) ? value : fallback;
}

function sanitizePayload(payload) {
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        try { JSON.stringify(payload); return payload; } catch { return {}; }
    }
    if (typeof payload === 'string') return { message: payload.slice(0, 2000) };
    return {};
}

function nowIso() { return new Date().toISOString(); }

function genId(prefix) {
    try {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
    } catch { /* ignore */ }
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// 校验：siteCode/assetCode 基础字段
function validateBindingInput(body) {
    const siteCode = sanitizeText(body.siteCode, 80);
    const assetCode = sanitizeText(body.assetCode, 80);
    const vendorElementId = sanitizeText(body.vendorElementId, 120);
    if (!siteCode || !SAFE_CODE_RE.test(siteCode)) return { error: 'siteCode 非法或为空' };
    if (!assetCode || !SAFE_CODE_RE.test(assetCode)) return { error: 'assetCode 非法或为空' };
    if (!vendorElementId || !SAFE_ELEMENT_RE.test(vendorElementId)) return { error: 'vendorElementId 非法或为空' };
    return {
        value: {
            siteCode, assetCode, vendorElementId,
            vendorProjectId: sanitizeText(body.vendorProjectId, 120) || null,
            bindingType: sanitizeEnum(body.bindingType, ['asset', 'station', 'segment', 'alarm'], 'asset'),
            metadata: sanitizePayload(body.metadata),
        },
    };
}

// --- RBAC 内联守卫 ------------------------------------------------------
function requireRoles(req, res, roles) {
    const role = req.user && req.user.role;
    if (!role) { res.status(401).json({ error: 'unauthorized', message: '需要登录' }); return false; }
    if (!roles.includes(role)) { res.status(403).json({ error: 'forbidden', message: '权限不足 (需 ' + roles.join('/') + ')' }); return false; }
    return true;
}

// --- Phase C: 远程供应商 API 调用骨架 (默认禁用，绝不自动发起) ----------
//   返回 { ok, status, data } 或抛错。仅当 allowRemoteCalls + apiConfigured 才发请求。
async function callVendorApi(method, relPath, { body, timeoutMs = 10000 } = {}) {
    const c = loadVendorConfig();
    if (!c.projectProxyEnabled) { const e = new Error('project proxy disabled'); e.code = 'proxy_disabled'; throw e; }
    if (!c.allowRemoteCalls) { const e = new Error('remote calls not allowed (需 SHANHAIJING_ALLOW_REMOTE_CALLS=1 且人工批准联调)'); e.code = 'remote_disabled'; throw e; }
    if (!apiConfigured(c)) { const e = new Error('vendor api not configured'); e.code = 'not_configured'; throw e; }

    const base = c.apiBaseUrl.replace(/\/+$/, '');
    const url = base + '/' + String(relPath).replace(/^\/+/, '');
    if (!isValidHttpUrl(url)) { const e = new Error('invalid vendor api url'); e.code = 'invalid_url'; throw e; }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
        const token = getCachedToken();
        if (token) headers.Authorization = `Bearer ${token}`;
        else if (c.apiToken) headers.Authorization = `Bearer ${c.apiToken}`;

        const res = await fetch(url, {
            method: String(method).toUpperCase(),
            headers,
            body: body ? JSON.stringify(body) : undefined,
            signal: controller.signal,
        });
        const text = await res.text();
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
        return { ok: res.ok, status: res.status, data };
    } finally {
        clearTimeout(timer);
    }
}

// 统一的 "代理未就绪" 响应：根据失败原因返回 501/502，附带清晰说明。
function proxyNotReady(res, err) {
    const code = err.code || 'unknown';
    const map = {
        proxy_disabled: [501, '供应商项目代理未启用 (SHANHAIJING_PROJECT_PROXY_ENABLED=0)'],
        remote_disabled: [501, '未开启远程调用，需 SHANHAIJING_ALLOW_REMOTE_CALLS=1 且人工批准联调'],
        not_configured: [501, '供应商 API 未配置 (SHANHAIJING_API_BASE_URL / TOKEN 或 USERNAME+PASSWORD)'],
        invalid_url: [502, '供应商 API 地址非法'],
    };
    const [status, message] = map[code] || [502, err.message || '供应商代理调用失败'];
    res.status(status).json({ error: 'vendor_proxy_unavailable', code, message });
}

// ==========================================================================
// 路由注册
// ==========================================================================
function registerVendorRoutes(app, { wrap, q } = {}) {

    // ----- Phase A -------------------------------------------------------
    app.get('/api/vendor/shanhaijing/config', wrap(async (req, res) => {
        res.json(getPublicVendorConfig());
    }));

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
                persisted = true; auditTableAvailable = true;
            } catch (err) {
                auditTableAvailable = false;
                console.warn('[VENDOR] message-audit 落库失败，回退日志：', err.message);
            }
        }
        if (!persisted) console.log('[VENDOR][audit]', JSON.stringify({ ...record, persisted: false }));
        res.status(201).json({ ok: true, persisted, vendor: VENDOR });
    }));

    // ----- Phase B: 本地资产映射 CRUD (写操作由 server.js WRITE_RULES 限 OPS_UP) -----
    app.get('/api/vendor/shanhaijing/bindings', wrap(async (req, res) => {
        const siteCode = sanitizeText(req.query.siteCode, 80);
        const assetCode = sanitizeText(req.query.assetCode, 80);
        const vendorElementId = sanitizeText(req.query.vendorElementId, 120);
        const params = [VENDOR];
        let where = 'vendor = $1';
        let idx = 2;
        if (siteCode) { where += ` AND site_code = $${idx++}`; params.push(siteCode); }
        if (assetCode) { where += ` AND asset_code = $${idx++}`; params.push(assetCode); }
        if (vendorElementId) { where += ` AND vendor_element_id = $${idx++}`; params.push(vendorElementId); }
        try {
            const { rows } = await q(
                `SELECT id, vendor, site_code, asset_code, vendor_project_id, vendor_element_id,
                        binding_type, metadata_json, created_at, updated_at
                 FROM vendor_asset_bindings WHERE ${where}
                 ORDER BY site_code, asset_code LIMIT 500`,
                params
            );
            res.json({ items: rows, total: rows.length });
        } catch (err) {
            console.warn('[VENDOR] bindings 查询失败：', err.message);
            res.json({ items: [], total: 0, error: 'bindings_unavailable', message: err.message });
        }
    }));

    app.post('/api/vendor/shanhaijing/bindings', wrap(async (req, res) => {
        const v = validateBindingInput(req.body || {});
        if (v.error) return res.status(400).json({ error: 'bad_request', message: v.error });
        const b = v.value;
        const id = genId('vbind');
        try {
            const { rows } = await q(
                `INSERT INTO vendor_asset_bindings
                    (id, vendor, site_code, asset_code, vendor_project_id, vendor_element_id, binding_type, metadata_json)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
                 ON CONFLICT (vendor, site_code, asset_code) DO UPDATE SET
                    vendor_project_id = EXCLUDED.vendor_project_id,
                    vendor_element_id = EXCLUDED.vendor_element_id,
                    binding_type = EXCLUDED.binding_type,
                    metadata_json = EXCLUDED.metadata_json,
                    updated_at = NOW()
                 RETURNING id, vendor, site_code, asset_code, vendor_project_id, vendor_element_id, binding_type, updated_at`,
                [id, VENDOR, b.siteCode, b.assetCode, b.vendorProjectId, b.vendorElementId, b.bindingType, JSON.stringify(b.metadata)]
            );
            res.status(201).json(rows[0]);
        } catch (err) {
            console.error('[VENDOR] bindings 写入失败：', err.message);
            res.status(500).json({ error: 'internal_error', message: err.message });
        }
    }));

    app.put('/api/vendor/shanhaijing/bindings/:id', wrap(async (req, res) => {
        const id = sanitizeText(req.params.id, 80);
        if (!id || !SAFE_ELEMENT_RE.test(id)) return res.status(400).json({ error: 'bad_request', message: 'id 非法' });
        const v = validateBindingInput(req.body || {});
        if (v.error) return res.status(400).json({ error: 'bad_request', message: v.error });
        const b = v.value;
        try {
            const { rows } = await q(
                `UPDATE vendor_asset_bindings SET
                    vendor_project_id = $3, vendor_element_id = $4, binding_type = $5,
                    metadata_json = $6::jsonb, updated_at = NOW()
                 WHERE vendor = $1 AND id = $2
                 RETURNING id, vendor, site_code, asset_code, vendor_project_id, vendor_element_id, binding_type, updated_at`,
                [VENDOR, id, b.vendorProjectId, b.vendorElementId, b.bindingType, JSON.stringify(b.metadata)]
            );
            if (!rows[0]) return res.status(404).json({ error: 'not_found', message: '绑定不存在' });
            res.json(rows[0]);
        } catch (err) {
            console.error('[VENDOR] bindings 更新失败：', err.message);
            res.status(500).json({ error: 'internal_error', message: err.message });
        }
    }));

    app.delete('/api/vendor/shanhaijing/bindings/:id', wrap(async (req, res) => {
        const id = sanitizeText(req.params.id, 80);
        if (!id || !SAFE_ELEMENT_RE.test(id)) return res.status(400).json({ error: 'bad_request', message: 'id 非法' });
        try {
            const { rowCount } = await q(
                `DELETE FROM vendor_asset_bindings WHERE vendor = $1 AND id = $2`,
                [VENDOR, id]
            );
            if (!rowCount) return res.status(404).json({ error: 'not_found', message: '绑定不存在' });
            res.json({ ok: true, id });
        } catch (err) {
            console.error('[VENDOR] bindings 删除失败：', err.message);
            res.status(500).json({ error: 'internal_error', message: err.message });
        }
    }));

    // ----- Phase B: 本地项目登记 (不调真实供应商 API) --------------------
    app.get('/api/vendor/shanhaijing/projects', wrap(async (req, res) => {
        const siteCode = sanitizeText(req.query.siteCode, 80);
        const params = [VENDOR];
        let where = 'vendor = $1';
        if (siteCode) { where += ' AND site_code = $2'; params.push(siteCode); }
        try {
            const { rows } = await q(
                `SELECT id, vendor, vendor_project_id, site_code, runtime_url, editor_url, status, metadata_json, created_at, updated_at
                 FROM vendor_projects WHERE ${where} ORDER BY created_at DESC LIMIT 200`,
                params
            );
            res.json({ items: rows, total: rows.length });
        } catch (err) {
            console.warn('[VENDOR] projects 查询失败：', err.message);
            res.json({ items: [], total: 0, error: 'projects_unavailable', message: err.message });
        }
    }));

    app.post('/api/vendor/shanhaijing/projects/local', wrap(async (req, res) => {
        const b = req.body || {};
        const vendorProjectId = sanitizeText(b.vendorProjectId, 120);
        const siteCode = sanitizeText(b.siteCode, 80);
        if (!vendorProjectId || !SAFE_ELEMENT_RE.test(vendorProjectId)) {
            return res.status(400).json({ error: 'bad_request', message: 'vendorProjectId 非法或为空' });
        }
        if (!siteCode || !SAFE_CODE_RE.test(siteCode)) {
            return res.status(400).json({ error: 'bad_request', message: 'siteCode 非法或为空' });
        }
        const id = genId('vproj');
        try {
            const { rows } = await q(
                `INSERT INTO vendor_projects (id, vendor, vendor_project_id, site_code, runtime_url, editor_url, status, metadata_json)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
                 RETURNING id, vendor, vendor_project_id, site_code, runtime_url, editor_url, status, created_at`,
                [id, VENDOR, vendorProjectId, siteCode,
                 sanitizeText(b.runtimeUrl, 300) || null, sanitizeText(b.editorUrl, 300) || null,
                 sanitizeEnum(b.status, ['active', 'draft', 'archived'], 'active'),
                 JSON.stringify(sanitizePayload(b.metadata))]
            );
            res.status(201).json(rows[0]);
        } catch (err) {
            console.error('[VENDOR] projects/local 写入失败：', err.message);
            res.status(500).json({ error: 'internal_error', message: err.message });
        }
    }));

    // ----- Phase C: 供应商 API 代理 (admin only, 默认 501, 不自动远程调用) -----
    app.post('/api/vendor/shanhaijing/auth/token', wrap(async (req, res) => {
        if (!requireRoles(req, res, STUDIO_ROLES)) return;
        // 命中缓存时直接返回模式标记 (不下发 token)
        if (getCachedToken()) return res.json({ ok: true, mode: 'server-side-cache', cached: true });
        try {
            const result = await callVendorApi('POST', 'auth/login', {
                body: { username: loadVendorConfig().apiUsername },
            });
            // 真实联调时：从 result.data 解析 token 并 setCachedToken(token, ttl)。
            // 骨架阶段不解析、不缓存任何凭证。
            res.json({ ok: result.ok, mode: 'remote', status: result.status });
        } catch (err) {
            proxyNotReady(res, err);
        }
    }));

    app.get('/api/vendor/shanhaijing/remote-projects', wrap(async (req, res) => {
        if (!requireRoles(req, res, STUDIO_ROLES)) return;
        try {
            const result = await callVendorApi('GET', 'api/v1/project/list');
            res.json({ ok: result.ok, status: result.status, items: (result.data && (result.data.list || result.data.items)) || [] });
        } catch (err) {
            proxyNotReady(res, err);
        }
    }));

    app.post('/api/vendor/shanhaijing/remote-projects', wrap(async (req, res) => {
        if (!requireRoles(req, res, STUDIO_ROLES)) return;
        try {
            const result = await callVendorApi('POST', 'api/v1/project/create', { body: req.body || {} });
            res.status(result.ok ? 201 : 502).json({ ok: result.ok, status: result.status, data: result.data });
        } catch (err) {
            proxyNotReady(res, err);
        }
    }));

    app.post('/api/vendor/shanhaijing/remote-projects/copy', wrap(async (req, res) => {
        if (!requireRoles(req, res, STUDIO_ROLES)) return;
        try {
            const result = await callVendorApi('POST', 'api/v1/project/copy', { body: req.body || {} });
            res.status(result.ok ? 201 : 502).json({ ok: result.ok, status: result.status, data: result.data });
        } catch (err) {
            proxyNotReady(res, err);
        }
    }));

    // ----- Phase D: 编辑端配置 + SSO 骨架 --------------------------------
    app.get('/api/vendor/shanhaijing/editor-config', wrap(async (req, res) => {
        if (!requireRoles(req, res, STUDIO_ROLES)) return;
        res.json(getEditorConfig());
    }));

    app.get('/api/vendor/shanhaijing/sso/metadata', wrap(async (req, res) => {
        res.json(getSsoMetadata());
    }));

    app.post('/api/vendor/shanhaijing/sso/assertion', wrap(async (req, res) => {
        // TODO(Phase D): 接入真实 SAML 断言校验 (签名/受众/有效期)，依赖 IdP 证书。
        // 当前明确不实现、不生成任何假 SAML / 假登录成功。
        res.status(501).json({
            error: 'not_implemented',
            message: 'SAML 断言处理未实现。需人工配置 IdP 证书 / Entry Point / Issuer 后再接入，禁止伪造登录态。',
        });
    }));
}

module.exports = {
    VENDOR,
    STUDIO_ROLES,
    OPS_ROLES,
    loadVendorConfig,
    getPublicVendorConfig,
    getEditorConfig,
    getSsoMetadata,
    getVendorReadiness,
    validateProductionVendorConfig,
    ensureVendorSchema,
    registerVendorRoutes,
};
