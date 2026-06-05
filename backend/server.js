const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const { Pool } = require('pg');
const mqtt = require('mqtt');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// ==========================================
// Middleware
// ==========================================
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(helmet({
    contentSecurityPolicy: false, // 允许前端加载 CDN 和 inline 脚本
    crossOriginEmbedderPolicy: false
}));
app.use(morgan('dev'));
app.use(express.json());

// 静态托管前端 (优先读取 /app/public，兼容本地开发 ../frontend)
const frontendPath = process.env.FRONTEND_PATH || path.join(__dirname, 'public');
app.use(express.static(frontendPath));

// ==========================================
// PostgreSQL Pool
// ==========================================
const pool = new Pool({
    host: process.env.PGHOST,
    port: process.env.PGPORT,
    database: process.env.PGDATABASE,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
});

// ==========================================
// MQTT Client
// ==========================================
const mqttUrl = process.env.MQTT_URL || 'mqtt://emqx:1883';
const mqttTopic = process.env.MQTT_TOPIC || 'factory/+/+/telemetry';
const clientId = `backend_ingestor_${Math.random().toString(16).slice(2, 10)}`;

const mqttClient = mqtt.connect(mqttUrl, {
    clientId,
    clean: true,
    connectTimeout: 4000,
    reconnectPeriod: 5000,
});

// ==========================================
// DB Auto-Healing & Seed
// ==========================================
async function initDbSchemaAndSeed() {
    try {
        console.log('[DB] Running auto-healing schema and seed...');
        
        // 1. 创建 devices 表
        await pool.query(`
            CREATE TABLE IF NOT EXISTS devices (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                location TEXT,
                status TEXT NOT NULL DEFAULT 'unknown',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        `);

        // 2. 创建 telemetry_data 表
        await pool.query(`
            CREATE TABLE IF NOT EXISTS telemetry_data (
                id BIGSERIAL PRIMARY KEY,
                device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
                metric_name TEXT NOT NULL,
                metric_value DOUBLE PRECISION NOT NULL,
                ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                raw_value DOUBLE PRECISION NULL,
                topic TEXT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        `);

        // 创建复合索引，优化时序查询性能
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_telemetry_device_ts ON telemetry_data (device_id, ts DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_telemetry_device_metric_ts ON telemetry_data (device_id, metric_name, ts DESC);`);

        // 3. 检查并插入初始设备元数据 (2号空压机)
        const res = await pool.query(`SELECT id FROM devices WHERE id = $1`, ['air_compressor_02']);
        if (res.rowCount === 0) {
            await pool.query(`
                INSERT INTO devices (id, name, location, status)
                VALUES ($1, $2, $3, $4)
            `, ['air_compressor_02', '2号空压机', 'Factory / Zone B / Compressor Room', 'online']);
            console.log('[DB] Seed data inserted: air_compressor_02 (2号空压机)');
        } else {
            console.log('[DB] Seed data already exists: air_compressor_02');
        }
        
        console.log('[DB] Auto-healing schema and seed completed.');
    } catch (err) {
        console.error('[DB] Auto-healing schema and seed failed:', err.message);
    }
}

async function checkDb() {
    try {
        await pool.query('SELECT 1');
        console.log('[DB] Connected successfully.');
        await initDbSchemaAndSeed();
    } catch (err) {
        console.error('[DB] Connection failed:', err.message);
        process.exit(1);
    }
}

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

mqttClient.on('message', async (topic, message) => {
    let payload;
    try {
        payload = JSON.parse(message.toString());
    } catch (err) {
        console.warn(`[MQTT] Invalid JSON on ${topic}:`, message.toString());
        return;
    }

    const deviceId = payload.deviceId;
    if (!deviceId) {
        console.warn('[MQTT] Missing deviceId in payload');
        return;
    }

    const metrics = {};
    const rawValues = {};
    
    // 解析新格式 (payload.metrics)
    if (payload.metrics && typeof payload.metrics === 'object') {
        for (const [key, value] of Object.entries(payload.metrics)) {
            if (typeof value === 'number' && isFinite(value)) {
                metrics[key] = value;
                if (payload.raw && typeof payload.raw[key] === 'number') {
                    rawValues[key] = payload.raw[key];
                }
            }
        }
    } else {
        // 兼容旧格式 (顶层数值字段)
        const ignoreKeys = ['deviceId', 'timestamp', 'ts', 'raw', 'status'];
        for (const [key, value] of Object.entries(payload)) {
            if (!ignoreKeys.includes(key) && typeof value === 'number' && isFinite(value)) {
                metrics[key] = value;
                if (payload.raw && typeof payload.raw[key] === 'number') {
                    rawValues[key] = payload.raw[key];
                }
            }
        }
    }

    if (Object.keys(metrics).length === 0) return;

    const ts = payload.timestamp || payload.ts || new Date().toISOString();
    const client = await pool.connect();
    
    try {
        await client.query('BEGIN');

        // Upsert device
        await client.query(
            `INSERT INTO devices (id, name, location, status, updated_at)
             VALUES ($1, $1, 'unknown', 'online', NOW())
             ON CONFLICT (id) DO UPDATE 
             SET status = 'online', updated_at = NOW()`,
            [deviceId]
        );

        // Insert telemetry
        for (const [metricName, metricValue] of Object.entries(metrics)) {
            const rawValue = rawValues[metricName] || null;
            await client.query(
                `INSERT INTO telemetry_data (device_id, metric_name, metric_value, ts, raw_value, topic)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [deviceId, metricName, metricValue, ts, rawValue, topic]
            );
        }
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[DB] Transaction error:', err.message);
    } finally {
        client.release();
    }
});

// ==========================================
// API Routes
// ==========================================
app.get('/healthz', async (req, res) => {
    let dbStatus = 'ok';
    let mqttStatus = 'ok';
    try { await pool.query('SELECT 1'); } catch (e) { dbStatus = 'error'; }
    if (!mqttClient.connected) mqttStatus = 'disconnected';
    
    const healthy = dbStatus === 'ok' && mqttStatus === 'ok';
    res.status(healthy ? 200 : 503).json({ status: healthy ? 'healthy' : 'unhealthy', db: dbStatus, mqtt: mqttStatus });
});

app.get('/api/devices', async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM devices ORDER BY id');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: 'Database error' });
    }
});

app.get('/api/history', async (req, res) => {
    const { deviceId, metricName, limit } = req.query;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });
    const lim = Math.min(parseInt(limit, 10) || 100, 1000);

    try {
        let query = 'SELECT metric_name, metric_value, ts, raw_value FROM telemetry_data WHERE device_id = $1';
        const params = [deviceId];
        if (metricName) {
            query += ' AND metric_name = $2';
            params.push(metricName);
        }
        query += ` ORDER BY ts DESC LIMIT $${params.length + 1}`;
        params.push(lim);

        const result = await pool.query(query, params);
        res.json({ deviceId, metricName: metricName || null, limit: lim, data: result.rows });
    } catch (err) {
        res.status(500).json({ error: 'Database error' });
    }
});

app.get('/api/latest', async (req, res) => {
    const { deviceId } = req.query;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });
    try {
        const query = `
            SELECT DISTINCT ON (metric_name) metric_name, metric_value, ts, raw_value 
            FROM telemetry_data WHERE device_id = $1 ORDER BY metric_name, ts DESC
        `;
        const result = await pool.query(query, [deviceId]);
        const latest = {};
        for (const row of result.rows) {
            latest[row.metric_name] = { value: row.metric_value, ts: row.ts, raw: row.raw_value };
        }
        res.json({ deviceId, data: latest });
    } catch (err) {
        res.status(500).json({ error: 'Database error' });
    }
});

// Fallback to index.html
app.get('*', (req, res) => {
    res.sendFile(path.join(frontendPath, 'index.html'));
});

// ==========================================
// Start & Graceful Shutdown
// ==========================================
app.listen(PORT, async () => {
    console.log(`[Server] Listening on port ${PORT}`);
    await checkDb();
});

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
