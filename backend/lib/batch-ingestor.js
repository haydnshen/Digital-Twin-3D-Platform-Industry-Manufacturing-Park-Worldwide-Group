// ==========================================================================
// MQTT 遥测批量摄入器
// 将逐条 MQTT 消息缓存为批量 INSERT，降低 PostgreSQL round-trip。
// 同时批量处理告警阈值判定。
// ==========================================================================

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

    async flush() {
        if (this.closed) return;
        clearTimeout(this.timer);
        const tRows = this.telemetryBuffer.splice(0);
        const aRows = this.alarmEvalBuffer.splice(0);
        if (!tRows.length && !aRows.length) {
            this.scheduleFlush();
            return;
        }

        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');

            if (tRows.length) {
                // 构建参数化批量 INSERT
                const values = [];
                const params = [];
                let idx = 1;
                for (const r of tRows) {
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

            // 告警判定：去重后逐个判定（阈值判定逻辑复杂，暂不适合完全批量）
            // 按 (assetCode, metricName) 去重，保留最新值
            const latestByMetric = new Map();
            for (const a of aRows) {
                const key = `${a.assetCode}::${a.metricName}`;
                const prev = latestByMetric.get(key);
                if (!prev || new Date(a.ts) > new Date(prev.ts)) latestByMetric.set(key, a);
            }
            if (this.evaluateAlarms && latestByMetric.size) {
                for (const a of latestByMetric.values()) {
                    await this.evaluateAlarms(client, a.assetCode, a.metricName, a.metricValue);
                }
            }

            await client.query('COMMIT');
            this.metrics.inserted += tRows.length;
            this.metrics.flushed += 1;
            this.metrics.lastFlushAt = new Date().toISOString();
        } catch (err) {
            await client.query('ROLLBACK');
            this.metrics.errors += 1;
            console.error('[BatchIngestor] flush error:', err.message);
        } finally {
            client.release();
            this.scheduleFlush();
        }
    }

    setAlarmEvaluator(fn) {
        this.evaluateAlarms = fn;
    }

    getMetrics() {
        return { ...this.metrics, buffered: this.telemetryBuffer.length + this.alarmEvalBuffer.length };
    }

    async close() {
        this.closed = true;
        clearTimeout(this.timer);
        await this.flush();
    }
}

module.exports = { BatchIngestor };
