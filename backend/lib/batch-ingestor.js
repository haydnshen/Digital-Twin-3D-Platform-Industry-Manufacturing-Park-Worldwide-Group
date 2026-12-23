// ==========================================================================
// MQTT 遥测批量摄入器
// 将逐条 MQTT 消息缓存为批量 INSERT，降低 PostgreSQL round-trip。
// 同时批量处理告警阈值判定。
// ==========================================================================

const crypto = require('node:crypto');

// ==========================================================================
// 通讯自动开户：provisionDeviceComm
// 资产导入时，若资产行含 protocol/endpoint/point_map，自动完成：
//   1) 解析 point_map JSON，在 telemetry_points 表初始化该设备全部测点；
//   2) 仅 protocol=mqtt 时，经 EMQX REST API 为该设备开户(凭证+精确 ACL)；
//   3) 把 { clientId, username, password, emqxStatus, points } 回写进 assets.parameters.comm。
// 设计原则：
//   - 幂等：测点 ON CONFLICT、EMQX 用户存在则更新、parameters 合并写回。
//   - 非致命：EMQX 不可达 / 未配置 / 接口异常一律降级为本地记录，绝不阻断导入事务。
//   - EMQX 鉴权对齐 server.js 既有约定：EMQX_API(base, 已含 /api/v5) +
//     EMQX_DASHBOARD_USER / EMQX_DASHBOARD_PASSWORD (dashboard 登录拿 Bearer)。
// 注意：EMQX HTTP 调用是事务外的外部副作用，若后续事务回滚，EMQX 侧凭证不会回滚
//       (MVP 可接受；未来可在 COMMIT 后再补开户)。
// ==========================================================================

// 与 server.js 既有约定对齐：EMQX_API(base, 已含 /api/v5) + dashboard 登录拿 Bearer。
// 不另起 EMQX_API_URL/KEY/SECRET，以免与本环境已生效的 dashboard 凭证体系冲突导致永远 SKIPPED。
const EMQX_API_BASE = process.env.EMQX_API || '';
const EMQX_DASH_USER = process.env.EMQX_DASHBOARD_USER || 'admin';
const EMQX_DASH_PW = process.env.EMQX_DASHBOARD_PASSWORD || '';
const EMQX_AUTHENTICATOR_ID = 'password_based:built_in_database';
let emqxBearerToken = null;

function generatePassword(len = 24) {
    // base64url 去掉易混字符后截断；强随机。
    const raw = crypto.randomBytes(Math.ceil(len * 1.5)).toString('base64url');
    return raw.replace(/[-_]/g, '').slice(0, len) || crypto.randomBytes(len).toString('hex');
}

function stablePointId(assetCode, metricName) {
    return 'point:' + crypto.createHash('sha1').update(`${assetCode}:${metricName}`).digest('hex').slice(0, 20);
}

// dashboard 登录获取 Bearer token（与 server.js emqxLogin 同口径，本模块自包含避免循环 require）。
async function emqxLogin(logger = console) {
    if (!EMQX_API_BASE || !EMQX_DASH_PW) return null;
    if (emqxBearerToken) return emqxBearerToken;
    try {
        const r = await fetch(`${EMQX_API_BASE}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: EMQX_DASH_USER, password: EMQX_DASH_PW }),
        });
        if (!r.ok) throw new Error(`login ${r.status}`);
        const { token } = await r.json();
        emqxBearerToken = token;
        return token;
    } catch (e) {
        logger.warn?.(`[provisionDeviceComm] EMQX 登录失败: ${e.message}`);
        return null;
    }
}

async function emqxRequest(path, { method = 'POST', body, accept = [200, 201, 204, 409] } = {}) {
    const token = await emqxLogin();
    if (!token) return { ok: false, skipped: true, reason: 'EMQX_API/EMQX_DASHBOARD_PASSWORD 未配置或登录失败' };
    try {
        const res = await fetch(`${EMQX_API_BASE.replace(/\/$/, '')}${path}`, {
            method,
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: body ? JSON.stringify(body) : undefined,
        });
        let detail = '';
        if (!accept.includes(res.status)) { try { detail = await res.text(); } catch { /* ignore */ } }
        return { ok: accept.includes(res.status), status: res.status, detail };
    } catch (err) {
        return { ok: false, error: err.message };
    }
}

// 为设备在 EMQX 创建账号 + 精确到 client_id 的发布/订阅 ACL。
async function registerEmqxDevice({ clientId, username, password }, logger = console) {
    const result = { provisioned: false, steps: [] };

    // 0) 未配置 EMQX：降级为本地记录。
    if (!EMQX_API_BASE || !EMQX_DASH_PW) {
        result.steps.push({ step: 'auth_user', skipped: true, reason: 'EMQX 未配置' });
        return { ...result, skipped: true };
    }

    // 1) 创建认证用户；409=已存在则 PUT 更新密码，保证 DB 密码与 EMQX 密码一致(幂等)。
    const authPath = `/authentication/${encodeURIComponent(EMQX_AUTHENTICATOR_ID)}/users`;
    let r = await emqxRequest(authPath, { body: { user_id: username, password, is_superuser: false } });
    if (r.status === 409) {
        // 已存在则 PUT 更新密码(user_id 在 path 中，body 不可再带，否则 EMQX 返回 unknown_field)。
        r = await emqxRequest(`${authPath}/${encodeURIComponent(username)}`, {
            method: 'PUT', body: { password, is_superuser: false }, accept: [200, 204],
        });
    }
    result.steps.push({ step: 'auth_user', ok: !!r.ok, status: r.status, error: r.error || r.reason || r.detail });

    // 2) 精确 ACL：仅允许该设备 publish 自己的 telemetry、subscribe 自己的 cmd。
    //    兼容 3 段式 factory/+/+/telemetry 与 5 段式 factory/+/+/+/+/telemetry。
    //    EMQX 5.3 built_in_database 规则端点 /rules/users，请求体为 [{username, rules:[...]}]。
    //    幂等：重复写入返回 400/409 视为规则已存在，同样视为成功。
    const rules = [
        { topic: `factory/+/${clientId}/telemetry`, action: 'publish' },
        { topic: `factory/+/+/+/${clientId}/telemetry`, action: 'publish' },
        { topic: `factory/+/${clientId}/cmd`, action: 'subscribe' },
        { topic: `factory/+/+/+/${clientId}/cmd`, action: 'subscribe' },
    ].map((x) => ({ ...x, permission: 'allow', qos: [0, 1, 2], retain: 'all' }));
    const rr = await emqxRequest('/authorization/sources/built_in_database/rules/users', {
        body: [{ username, rules }],
        accept: [200, 201, 204, 400, 409],
    });
    result.steps.push({ step: 'acl', ok: !!rr.ok, status: rr.status, error: rr.error || rr.reason || rr.detail });

    result.provisioned = result.steps.every((s) => s.ok || s.skipped);
    return result;
}

/**
 * 为单个资产执行通讯开户。
 * @param {import('pg').PoolClient} client 当前事务连接(测点与 parameters 回写复用同一事务)。
 * @param {object} asset 资产行 { assetCode, protocol, endpoint, pointMap }
 * @param {object} logger 可选日志器，默认 console。
 * @returns {Promise<object>} 开户结果摘要 { assetCode, protocol, points[], emqx, skipped }
 */
async function provisionDeviceComm(client, asset, logger = console) {
    const log = logger || console;
    const assetCode = asset.assetCode || asset.asset_code;
    const protocol = String(asset.protocol || '').toLowerCase();
    const endpoint = asset.endpoint || null;
    const pointMapRaw = asset.pointMap || asset.point_map;
    const out = { assetCode, protocol, endpoint, points: [], emqx: null, skipped: false };

    if (!assetCode || !protocol) {
        out.skipped = true;
        out.reason = '缺少 asset_code 或 protocol';
        return out;
    }

    // 1) 解析 point_map JSON，初始化测点 (无脑建好)。
    let pointMap = {};
    if (pointMapRaw) {
        try {
            pointMap = JSON.parse(pointMapRaw);
            if (!pointMap || typeof pointMap !== 'object' || Array.isArray(pointMap)) pointMap = {};
        } catch (e) {
            log.warn?.(`[provisionDeviceComm] ${assetCode} point_map 非法 JSON，跳过测点初始化: ${e.message}`);
        }
    }

    const assetRow = (await client.query('SELECT id FROM assets WHERE asset_code = $1', [assetCode])).rows[0];
    if (assetRow) {
        for (const [key, specRaw] of Object.entries(pointMap)) {
            const spec = (specRaw && typeof specRaw === 'object') ? specRaw : {};
            const metricName = spec.metric || key;
            const pointCode = `${assetCode}.${metricName}`;
            try {
                await client.query(`
                    INSERT INTO telemetry_points
                        (id, asset_id, point_code, name, metric_name, unit, data_type, protocol, address_ref, attributes)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
                    ON CONFLICT (point_code) DO UPDATE SET
                        name=EXCLUDED.name, unit=EXCLUDED.unit, protocol=EXCLUDED.protocol,
                        address_ref=EXCLUDED.address_ref, attributes=EXCLUDED.attributes, updated_at=NOW()
                `, [
                    stablePointId(assetCode, metricName), assetRow.id, pointCode,
                    spec.name || `${assetCode} ${metricName}`, metricName, spec.unit || null,
                    spec.data_type || 'AI', protocol.toUpperCase(), spec.address_ref || key,
                    JSON.stringify(spec || {}),
                ]);
                out.points.push(pointCode);
            } catch (e) {
                log.warn?.(`[provisionDeviceComm] ${assetCode} 建测点 ${pointCode} 失败: ${e.message}`);
            }
        }
    }

    // 2) 仅 mqtt 在 EMQX 开户；其它协议(modbus/opcua/...)先建本地凭证记录，EMQX 留待网关适配。
    if (protocol === 'mqtt') {
        const password = generatePassword(24);
        const clientId = assetCode;
        const emqx = await registerEmqxDevice({ clientId, username: assetCode, password }, log);
        out.emqx = emqx;
        out.clientId = clientId;
        out.username = assetCode;
        out.password = password;
        if (!emqx.provisioned && !emqx.skipped) {
            log.warn?.(`[provisionDeviceComm] ${assetCode} EMQX 开户未完全成功(已降级为本地记录): ${JSON.stringify(emqx.steps)}`);
        }
    }

    // 3) 回写 assets.parameters.comm (合并已有 parameters，零丢失)。
    try {
        const cur = (await client.query('SELECT parameters FROM assets WHERE asset_code = $1', [assetCode])).rows[0];
        const params = (cur && cur.parameters && typeof cur.parameters === 'object') ? cur.parameters : {};
        params.comm = {
            protocol,
            endpoint,
            clientId: out.clientId || assetCode,
            username: out.username || assetCode,
            ...(out.password ? { password: out.password } : {}),
            provisionedAt: new Date().toISOString(),
            emqxStatus: out.emqx
                ? (out.emqx.provisioned ? 'ACTIVE' : (out.emqx.skipped ? 'SKIPPED' : 'ERROR'))
                : 'LOCAL_ONLY',
            points: out.points,
        };
        await client.query('UPDATE assets SET parameters = $1, updated_at = NOW() WHERE asset_code = $2', [JSON.stringify(params), assetCode]);
    } catch (e) {
        log.warn?.(`[provisionDeviceComm] ${assetCode} 回写 parameters.comm 失败: ${e.message}`);
    }

    return out;
}


// 单条 INSERT 的行数上限 (PG 参数上限 65535，每行 7 个参数)
const INSERT_CHUNK = 1000;

class BatchIngestor {
    constructor(pool, options = {}) {
        this.pool = pool;
        this.batchSize = Math.max(10, Math.min(Number(options.batchSize) || 100, 2000));
        this.flushMs = Math.max(50, Math.min(Number(options.flushMs) || 500, 5000));
        this.telemetryBuffer = [];
        this.alarmEvalBuffer = []; // { assetCode, pointCode, metricName, metricValue }
        this.metrics = { inserted: 0, flushed: 0, errors: 0, lastFlushAt: null };
        this.timer = null;
        this.closed = false;
        this.flushing = null; // 同一时刻只跑一个 flush：突发消息自然合并成大批次
        this.scheduleFlush();
    }

    scheduleFlush() {
        if (this.closed) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.flush(), this.flushMs);
    }

    add(rows) {
        if (this.closed) return;
        if (!Array.isArray(rows)) rows = [rows];
        for (const row of rows) {
            if (!row || !row.assetCode || !row.metricName || typeof row.metricValue !== 'number') continue;
            this.telemetryBuffer.push(row);
        }
        if (this.telemetryBuffer.length >= this.batchSize) {
            this.flush();
        } else {
            this.scheduleFlush();
        }
    }

    addAlarmEval(evalItems) {
        if (this.closed) return;
        if (!Array.isArray(evalItems)) evalItems = [evalItems];
        for (const item of evalItems) {
            if (!item || !item.assetCode || !item.metricName || typeof item.metricValue !== 'number') continue;
            this.alarmEvalBuffer.push(item);
        }
        if (this.alarmEvalBuffer.length >= this.batchSize) {
            this.flush();
        } else {
            this.scheduleFlush();
        }
    }

    flush() {
        if (this.flushing) return this.flushing;
        clearTimeout(this.timer);
        if (!this.telemetryBuffer.length && !this.alarmEvalBuffer.length) {
            this.scheduleFlush();
            return Promise.resolve();
        }
        this.flushing = this.writeBatch()
            .catch((err) => {
                this.metrics.errors += 1;
                console.error('[BatchIngestor] flush error:', err.message);
            })
            .finally(() => {
                this.flushing = null;
                this.scheduleFlush();
            });
        return this.flushing;
    }

    async writeBatch() {
        const tRows = this.telemetryBuffer.splice(0);
        const aRows = this.alarmEvalBuffer.splice(0);

        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');

            // 外键要求资产先存在：同一事务内补建缺失的资产
            let committed = null;
            if (this.ensureAssets) {
                const codes = new Set();
                for (const r of tRows) codes.add(r.assetCode);
                for (const a of aRows) codes.add(a.assetCode);
                committed = await this.ensureAssets(client, [...codes]);
            }

            for (let off = 0; off < tRows.length; off += INSERT_CHUNK) {
                // 构建参数化批量 INSERT
                const values = [];
                const params = [];
                let idx = 1;
                for (const r of tRows.slice(off, off + INSERT_CHUNK)) {
                    values.push(`($${idx},$${idx + 1},$${idx + 2},$${idx + 3},$${idx + 4},$${idx + 5},$${idx + 6})`);
                    params.push(
                        r.assetCode,
                        r.pointCode || null,
                        r.metricName,
                        r.metricValue,
                        r.rawValue ?? null,
                        r.topic || null,
                        r.ts,
                    );
                    idx += 7;
                }
                await client.query(`
                    INSERT INTO telemetry_data (asset_code, point_code, metric_name, metric_value, raw_value, topic, ts)
                    VALUES ${values.join(',')}
                    ON CONFLICT (asset_code, metric_name, ts) DO NOTHING
                `, params);
            }

            // 告警判定：按 (assetCode, metricName) 去重保留最新值，整批交给判定器
            const latestByMetric = new Map();
            for (const a of aRows) {
                const key = `${a.assetCode}::${a.metricName}`;
                const prev = latestByMetric.get(key);
                if (!prev || new Date(a.ts) > new Date(prev.ts)) latestByMetric.set(key, a);
            }
            if (this.evaluateAlarms && latestByMetric.size) {
                await this.evaluateAlarms(client, [...latestByMetric.values()]);
            }

            await client.query('COMMIT');
            committed?.();
            this.metrics.inserted += tRows.length;
            this.metrics.flushed += 1;
            this.metrics.lastFlushAt = new Date().toISOString();
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {}); // 连接已断时 ROLLBACK 也会失败，保留原始错误
            this.onError?.(err);
            throw err;
        } finally {
            client.release();
        }
    }

    setAlarmEvaluator(fn) {
        this.evaluateAlarms = fn;
    }

    // fn(client, assetCodes) => 事务提交后回调
    setAssetEnsurer(fn, onError) {
        this.ensureAssets = fn;
        this.onError = onError;
    }

    getMetrics() {
        return { ...this.metrics, buffered: this.telemetryBuffer.length + this.alarmEvalBuffer.length };
    }

    async close() {
        this.closed = true;
        clearTimeout(this.timer);
        await this.flushing;
        await this.flush();
        clearTimeout(this.timer);
    }
}

module.exports = { BatchIngestor, provisionDeviceComm };
