// ==========================================================================
// 时序数据写入与保留策略
//   TELEMETRY_PERSIST_MS      每个资产(指标)在该时间窗内最多落库一条；0=每条都落库
//   TELEMETRY_RETENTION_HOURS 超过该时长的 telemetry_data 每小时分批删除；0=关闭
// ==========================================================================

// 按对齐的时间窗节流：同一窗内的后续样本只进实时缓存/告警判定，不落库
function createPersistGate(intervalMs) {
    if (!(intervalMs > 0)) return () => true;
    const lastBucket = new Map();
    return (assetCode, metricName, tsMs) => {
        const key = `${assetCode}\n${metricName}`;
        const bucket = Math.floor(tsMs / intervalMs);
        if (lastBucket.get(key) === bucket) return false;
        lastBucket.set(key, bucket);
        return true;
    };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const INDEX_NAME = 'idx_telemetry_ts';

// 分批删除需要 ts 上的 B-tree (BRIN 在空间回收复用后失去选择性)。CONCURRENTLY 不阻塞写入。
async function ensureTsIndex(pool, log) {
    try {
        const { rows } = await pool.query('SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass($1)', [INDEX_NAME]);
        if (rows[0]?.indisvalid) return;
        if (rows.length) await pool.query(`DROP INDEX CONCURRENTLY IF EXISTS ${INDEX_NAME}`); // 上次建索引中断
        const started = Date.now();
        await pool.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${INDEX_NAME} ON telemetry_data (ts)`);
        log.log(`[RETENTION] 已创建索引 ${INDEX_NAME} (${Date.now() - started}ms)`);
    } catch (err) {
        log.warn(`[RETENTION] 创建索引 ${INDEX_NAME} 失败(继续用现有索引): ${err.message}`);
    }
}

async function purgeOnce(pool, hours, { batch = 5000, pauseMs = 200, log = console } = {}) {
    const cutoff = new Date(Date.now() - hours * 3_600_000).toISOString();
    const started = Date.now();
    let deleted = 0;
    let batches = 0;
    for (;;) {
        const { rowCount } = await pool.query(`
            DELETE FROM telemetry_data
            WHERE id = ANY(ARRAY(SELECT id FROM telemetry_data WHERE ts < $1 ORDER BY ts LIMIT $2))
        `, [cutoff, batch]);
        deleted += rowCount;
        batches += 1;
        if (rowCount < batch) break;
        await sleep(pauseMs);
    }
    log.log(`[RETENTION] 删除 ${deleted} 行 (ts < ${cutoff}, ${batches} 批, ${Date.now() - started}ms)`);
    return deleted;
}

function startRetention(pool, hours, { firstDelayMs = 30_000, everyMs = 3_600_000, log = console } = {}) {
    if (!(hours > 0)) return null;
    let running = false;
    const run = async () => {
        if (running) return;
        running = true;
        try {
            await ensureTsIndex(pool, log);
            await purgeOnce(pool, hours, { log });
        } catch (err) {
            log.error('[RETENTION] 清理失败:', err.message);
        } finally {
            running = false;
        }
    };
    log.log(`[RETENTION] 已启用：保留 ${hours} 小时，每 ${Math.round(everyMs / 60_000)} 分钟清理一次`);
    setTimeout(run, firstDelayMs).unref();
    setInterval(run, everyMs).unref();
    return run;
}

module.exports = { createPersistGate, startRetention, purgeOnce };
