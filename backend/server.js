// ==========================================================================
// IIoT 数字孪生后端 · Express API + MQTT 采集入库
// --------------------------------------------------------------------------
// 能力：多基地资产树 / 测点台账 / 时序遥测 / 阈值告警闭环 / 工单 / 批量资产导入
// 设计：所有 SQL 参数化；启动时执行 db/init.sql (幂等迁移)；异常不致服务崩溃。
// ==========================================================================
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const { Pool } = require('pg');
const mqtt = require('mqtt');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const XLSX = require('xlsx');

const app = express();
const PORT = process.env.PORT || 3000;

const genId = (prefix) => `${prefix}-${crypto.randomUUID()}`;

// ==========================================================================
// Middleware
// ==========================================================================
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(helmet({
    contentSecurityPolicy: false, // 允许前端加载 CDN 和 inline 脚本 (生产建议收紧)
    crossOriginEmbedderPolicy: false,
}));
app.use(morgan('dev'));
app.use(express.json({ limit: '5mb' }));

// 静态托管前端 (容器内 /app/public；本地开发回退 ../frontend)
const frontendPath = process.env.FRONTEND_PATH || path.join(__dirname, 'public');
app.use(express.static(frontendPath));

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

const q = (text, params) => pool.query(text, params);

// 包装异步路由，统一捕获异常 -> 500 (避免未处理 Promise 拒绝)
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
    console.error(`[API] ${req.method} ${req.path} error:`, err.message);
    if (!res.headersSent) res.status(500).json({ error: 'internal_error', message: err.message });
});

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
            SELECT a.asset_code, p.point_code, p.metric_name, p.unit,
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

// 入库时的告警闭环：越限则开启告警(去重)，恢复正常则自动关闭
async function evaluateAlarms(client, assetCode, metricName, value) {
    const t = thresholdCache.get(`${assetCode}::${metricName}`);
    if (!t) return;
    const breach = evaluateThreshold(t, value);
    if (breach) {
        const title = `${t.assetName || assetCode} · ${metricName} ${breach.level === 'ALARM' ? '告警' : '预警'}`;
        // 依赖部分唯一索引 uq_alarm_open 去重 (同资产+测点+级别 仅一条未关闭)
        await client.query(`
            INSERT INTO alarm_events (id, asset_code, point_code, metric_name, title, level, status, source, value_text, threshold_text)
            VALUES ($1,$2,$3,$4,$5,$6,'OPEN','threshold',$7,$8)
            ON CONFLICT (asset_code, point_code, level) WHERE status <> 'CLOSED' DO NOTHING
        `, [genId('alm'), assetCode, t.pointCode, metricName, title, breach.level,
            `${value}${t.unit || ''}`, breach.threshold]);
    } else {
        // 恢复正常：自动关闭该资产该测点的未关闭阈值告警
        await client.query(`
            UPDATE alarm_events SET status='CLOSED', closed_at=NOW(), updated_at=NOW()
            WHERE asset_code=$1 AND point_code=$2 AND status<>'CLOSED' AND source='threshold'
        `, [assetCode, t.pointCode]);
    }
}

// ==========================================================================
// MQTT 采集入库
// ==========================================================================
const mqttUrl = process.env.MQTT_URL || 'mqtt://emqx:1883';
const mqttTopic = process.env.MQTT_TOPIC || 'factory/+/+/telemetry';
const clientId = `backend_ingestor_${Math.random().toString(16).slice(2, 10)}`;

const mqttClient = mqtt.connect(mqttUrl, {
    clientId, clean: true, connectTimeout: 4000, reconnectPeriod: 5000,
});

mqttClient.on('connect', () => {
    console.log(`[MQTT] Connected to ${mqttUrl}`);
    mqttClient.subscribe(mqttTopic, (err) => {
        if (err) console.error('[MQTT] Subscribe error:', err);
        else console.log(`[MQTT] Subscribed to ${mqttTopic}`);
    });
});
mqttClient.on('reconnect', () => console.log('[MQTT] Reconnecting...'));
mqttClient.on('error', (err) => console.error('[MQTT] Error:', err.message));
mqttClient.on('close', () => console.log('[MQTT] Connection closed'));

// 未知设备自动发现：在 默认基地/未分配区域 下创建一个设备级资产
async function ensureDeviceAsset(client, assetCode) {
    await client.query(`
        INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, status)
        VALUES ($1, 'site-default', 'asset-unassigned', $2, $2, 'GENERIC', 'DEVICE', 'NORMAL')
        ON CONFLICT (asset_code) DO UPDATE SET updated_at = NOW()
    `, [genId('asset'), assetCode]);
}

mqttClient.on('message', async (topic, message) => {
    let payload;
    try {
        payload = JSON.parse(message.toString());
    } catch (err) {
        console.warn(`[MQTT] Invalid JSON on ${topic}:`, message.toString());
        return;
    }
    const deviceId = payload.deviceId;
    if (!deviceId) { console.warn('[MQTT] Missing deviceId'); return; }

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

    const ts = payload.timestamp || payload.ts || new Date().toISOString();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await ensureDeviceAsset(client, deviceId);
        for (const [metricName, metricValue] of Object.entries(metrics)) {
            await client.query(`
                INSERT INTO telemetry_data (asset_code, point_code, metric_name, metric_value, raw_value, topic, ts)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
            `, [deviceId, null, metricName, metricValue, rawValues[metricName] ?? null, topic, ts]);
            await evaluateAlarms(client, deviceId, metricName, metricValue);
        }
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[DB] Ingest transaction error:', err.message);
    } finally {
        client.release();
    }
});

// ==========================================================================
// API · 健康检查
// ==========================================================================
app.get('/healthz', wrap(async (req, res) => {
    let db = 'ok';
    try { await q('SELECT 1'); } catch { db = 'error'; }
    const mqttStatus = mqttClient.connected ? 'ok' : 'disconnected';
    const healthy = db === 'ok' && mqttStatus === 'ok';
    res.status(healthy ? 200 : 503).json({ status: healthy ? 'healthy' : 'unhealthy', db, mqtt: mqttStatus });
}));

// ==========================================================================
// API · 生产基地
// ==========================================================================
app.get('/api/sites', wrap(async (req, res) => {
    const { rows } = await q('SELECT * FROM sites ORDER BY site_code');
    res.json({ items: rows });
}));

// ==========================================================================
// API · 资产树
// ==========================================================================
app.get('/api/assets', wrap(async (req, res) => {
    const { siteId, parentId, level, type, q: kw, limit } = req.query;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (siteId) add('site_id', siteId);
    if (parentId) add('parent_id', parentId);
    if (level) add('level_code', level);
    if (type) add('asset_type', type);
    if (kw) { params.push(`%${kw}%`); where.push(`(name ILIKE $${params.length} OR asset_code ILIKE $${params.length})`); }
    let sql = 'SELECT * FROM assets';
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    sql += ' ORDER BY level_code, asset_code';
    const lim = Math.min(parseInt(limit, 10) || 500, 5000);
    params.push(lim); sql += ` LIMIT $${params.length}`;
    const { rows } = await q(sql, params);
    res.json({ items: rows });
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
    if (!b.assetCode || !b.name) return res.status(400).json({ error: 'assetCode and name are required' });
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

// ==========================================================================
// API · 测点
// ==========================================================================
app.get('/api/points', wrap(async (req, res) => {
    const { assetCode } = req.query;
    let sql = `SELECT p.* FROM telemetry_points p`;
    const params = [];
    if (assetCode) {
        params.push(assetCode);
        sql += ` JOIN assets a ON a.id = p.asset_id WHERE a.asset_code = $1`;
    }
    sql += ' ORDER BY p.point_code';
    const { rows } = await q(sql, params);
    res.json({ items: rows });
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
const SITE_COLS = new Set(['site_code', 'name', 'region', 'address']);
const ASSET_COLS = new Set(['site_code', 'parent_code', 'asset_code', 'name', 'asset_type', 'level_code', 'industry_tags', 'location', 'model_ref']);
const POINT_COLS = new Set(['asset_code', 'point_code', 'name', 'metric_name', 'unit', 'data_type', 'protocol', 'address_ref', 'scale', 'frequency', 'warn_low', 'warn_high', 'alarm_low', 'alarm_high']);

// 将「表头键值」行数组映射为导入 bundle (CSV 与 xlsx 共用；列名见 templates/field-guide.md)
// 标准列映射到字段；多余列归集到 metadata/parameters/attributes 弹性 JSON，确保零丢失。
function mapImportRows(siteRows = [], assetRows = [], pointRows = []) {
    const sites = siteRows.map(normRow).map((r) => ({
        siteCode: r.site_code, name: r.name, region: r.region, address: r.address,
        metadata: extraCols(r, SITE_COLS),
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
    return { sites, assets, points };
}

// CSV 文本 -> bundle
function csvToImportBundle({ sitesCsv, assetsCsv, pointsCsv }) {
    return mapImportRows(parseCsv(sitesCsv), parseCsv(assetsCsv), parseCsv(pointsCsv));
}

// xlsx 工作簿 Buffer -> bundle (按 sheet 名匹配，兼容中英文)
const SHEET_ALIASES = {
    sites: ['sites', '基地', '生产基地', 'site'],
    assets: ['assets', '资产', '资产树', 'asset'],
    points: ['points', '测点', '测点台账', 'point'],
};
function pickSheet(wb, key) {
    const aliases = SHEET_ALIASES[key];
    const name = wb.SheetNames.find((n) => aliases.includes(String(n).trim().toLowerCase()) || aliases.includes(String(n).trim()));
    if (!name) return [];
    return XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '' });
}
function xlsxToImportBundle(buffer) {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    return mapImportRows(pickSheet(wb, 'sites'), pickSheet(wb, 'assets'), pickSheet(wb, 'points'));
}

// ==========================================================================
// 导入核心 (JSON 与 CSV 两个入口共用)；单事务、幂等、父子两遍写入。
//   payload: { sites?, gateways?, assets[], points?, projectId?, profileId?, committedBy? }
// ==========================================================================
async function runImport(payload = {}) {
    const assets = Array.isArray(payload.assets) ? payload.assets : [];
    const points = Array.isArray(payload.points) ? payload.points : [];
    const sites = Array.isArray(payload.sites) ? payload.sites : [];
    const gateways = Array.isArray(payload.gateways) ? payload.gateways : [];
    if (assets.length === 0) { const e = new Error('assets is required'); e.status = 400; throw e; }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        for (const s of sites) {
            await client.query(`
                INSERT INTO sites (id, site_code, name, region, address, status, metadata)
                VALUES ($1,$2,$3,$4,$5,$6,$7)
                ON CONFLICT (site_code) DO UPDATE SET name=EXCLUDED.name, region=EXCLUDED.region, address=EXCLUDED.address, metadata=EXCLUDED.metadata, updated_at=NOW()
            `, [s.id || genId('site'), s.siteCode || s.site_code, s.name, s.region || null, s.address || null, s.status || 'active', JSON.stringify(s.metadata || {})]);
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

        const counts = { sites: sites.length, gateways: gateways.length, assets: assets.length, points: points.length };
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
        res.status(201).json({ ...out, parsed: { sites: bundle.sites.length, assets: bundle.assets.length, points: bundle.points.length } });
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
            res.status(201).json({ ...out, parsed: { sites: bundle.sites.length, assets: bundle.assets.length, points: bundle.points.length } });
        } catch (err) {
            console.error('[IMPORT-XLSX] error:', err.message);
            res.status(err.status || 400).json({ error: 'import_failed', message: err.message });
        }
    });

// 生成 .xlsx 导入模板 (4 个 sheet：sites/assets/points/device-type-catalog)，客户下载后用 Excel 直接填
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
            csv: 'POST /api/assets/import/csv (body: { sitesCsv, assetsCsv, pointsCsv })',
        },
        templates: [
            { name: 'Excel导入模板(推荐,含4个sheet)', file: '/api/asset-import/templates/xlsx' },
            { name: '生产基地模板(CSV)', file: '/templates/sites-template.csv' },
            { name: '资产树模板(CSV)', file: '/templates/assets-template.csv' },
            { name: '测点台账模板(CSV)', file: '/templates/points-template.csv' },
            { name: '设备类型字典(100类)', file: '/templates/device-type-catalog.csv' },
            { name: '字段填写说明', file: '/templates/field-guide.md' },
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
    let sql = 'SELECT metric_name, metric_value, raw_value, ts FROM telemetry_data WHERE asset_code = $1';
    const params = [assetCode];
    if (metricName) { params.push(metricName); sql += ` AND metric_name = $${params.length}`; }
    params.push(lim); sql += ` ORDER BY ts DESC LIMIT $${params.length}`;
    const { rows } = await q(sql, params);
    res.json({ assetCode, metricName: metricName || null, limit: lim, data: rows });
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
    const { assetCode, status, level } = req.query;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (assetCode) add('asset_code', assetCode);
    if (status) add('status', status);
    if (level) add('level', level);
    let sql = 'SELECT * FROM alarm_events';
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    const lim = Math.min(parseInt(req.query.limit, 10) || 200, 2000);
    params.push(lim); sql += ` ORDER BY occurred_at DESC LIMIT $${params.length}`;
    const { rows } = await q(sql, params);
    res.json({ items: rows });
}));

// 确认 / 关闭告警
app.patch('/api/alarms/:id', wrap(async (req, res) => {
    const { status, actor } = req.body || {};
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
    const alarm = (await q('SELECT * FROM alarm_events WHERE id = $1', [req.params.id])).rows[0];
    if (!alarm) return res.status(404).json({ error: 'not_found' });
    const b = req.body || {};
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
app.get('/api/workorders', wrap(async (req, res) => {
    const { assetCode, status } = req.query;
    const where = [];
    const params = [];
    const add = (col, val) => { params.push(val); where.push(`${col} = $${params.length}`); };
    if (assetCode) add('asset_code', assetCode);
    if (status) add('status', status);
    let sql = 'SELECT * FROM workorders';
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    sql += ' ORDER BY created_at DESC LIMIT 500';
    const { rows } = await q(sql, params);
    res.json({ items: rows });
}));

app.post('/api/workorders', wrap(async (req, res) => {
    const b = req.body || {};
    if (!b.assetCode || !b.title) return res.status(400).json({ error: 'assetCode and title are required' });
    const { rows } = await q(`
        INSERT INTO workorders (id, asset_code, title, status, assignee, priority, source, description)
        VALUES ($1,$2,$3,'OPEN',$4,$5,'manual',$6) RETURNING *
    `, [genId('wo'), b.assetCode, b.title, b.assignee || null, b.priority || 'MEDIUM', b.description || null]);
    res.status(201).json(rows[0]);
}));

app.patch('/api/workorders/:id', wrap(async (req, res) => {
    const b = req.body || {};
    const { rows } = await q(`
        UPDATE workorders SET
            status   = COALESCE($1, status),
            assignee = COALESCE($2, assignee),
            priority = COALESCE($3, priority),
            updated_at = NOW()
        WHERE id = $4 RETURNING *
    `, [b.status || null, b.assignee || null, b.priority || null, req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(rows[0]);
}));

// ==========================================================================
// 前端 SPA 回退
// ==========================================================================
app.get('*', (req, res) => res.sendFile(path.join(frontendPath, 'index.html')));

// ==========================================================================
// 启动与优雅退出
// ==========================================================================
async function start() {
    try {
        await q('SELECT 1');
        console.log('[DB] Connected successfully.');
    } catch (err) {
        console.error('[DB] Connection failed:', err.message);
        process.exit(1);
    }
    await applySchema();
    await refreshThresholdCache();
    setInterval(refreshThresholdCache, 60_000).unref();
    app.listen(PORT, () => console.log(`[Server] Listening on port ${PORT}`));
}
start();

function shutdown() {
    console.log('\n[Server] Shutting down gracefully...');
    mqttClient.end(true);
    pool.end(() => {
        console.log('[Server] Closed DB pool and MQTT. Exiting.');
        process.exit(0);
    });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
