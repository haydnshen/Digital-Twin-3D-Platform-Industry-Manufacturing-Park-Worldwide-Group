// ==========================================================================
// 数字孪生 · 模型转换微服务 (异步 Worker)
// --------------------------------------------------------------------------
// 职责：
//   1. 轮询 PostgreSQL 的 model_versions 表，处理 status = 'QUEUED_FOR_CONVERSION' 的记录
//   2. 调用外部转换命令（IfcConvert/Blender/FBX2glTF/vendor SaaS）生成 GLB
//   3. 更新 model_versions 状态为 CONVERTED/FAILED，并写 audit_log
//
// 部署：作为独立容器运行，与 backend 共享 model-uploads 卷与 PG。
// 配置：
//   CONVERTER_COMMAND  - 转换命令模板；留空则使用内置 no-op 占位（仅重命名文件）
//   CONVERTER_POLL_MS  - 轮询间隔 (默认 5000ms)
//   CONVERTER_PARALLEL - 并发数 (默认 1，大内存节点可加大)
// ==========================================================================
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const genId = (prefix) => `${prefix}-${crypto.randomUUID()}`;

const pool = new Pool({
    host: process.env.PGHOST,
    port: process.env.PGPORT,
    database: process.env.PGDATABASE,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    max: Number(process.env.PG_POOL_MAX || 2),
});

const q = (text, params) => pool.query(text, params);

const MODEL_UPLOAD_ROOT = path.resolve(process.env.MODEL_UPLOAD_ROOT || '/app/storage/model-uploads');
const CONVERTER_COMMAND = (process.env.CONVERTER_COMMAND || '').trim();
const POLL_MS = Number(process.env.CONVERTER_POLL_MS || 5000);
const PARALLEL = Math.max(1, Number(process.env.CONVERTER_PARALLEL || 1));

function ensureDir(dir) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function localPathFromUri(uri) {
    if (!uri) return null;
    if (uri.startsWith('/uploaded-models/')) {
        const rel = uri.replace(/^\/uploaded-models\//, '').split('/').map(decodeURIComponent).join(path.sep);
        const abs = path.resolve(MODEL_UPLOAD_ROOT, rel);
        return abs.startsWith(MODEL_UPLOAD_ROOT) ? abs : null;
    }
    if (!/^https?:\/\//i.test(uri)) {
        const abs = path.resolve(MODEL_UPLOAD_ROOT, uri);
        return abs.startsWith(MODEL_UPLOAD_ROOT) ? abs : null;
    }
    return null; // 对象存储 URI 需先下载
}

function publicUriFromAbs(absPath) {
    const rel = path.relative(MODEL_UPLOAD_ROOT, absPath).split(path.sep).map(encodeURIComponent).join('/');
    return `/uploaded-models/${rel}`;
}

function sleep(ms) {
    return new Promise((res) => setTimeout(res, ms));
}

// 已是 glTF 容器格式(.glb/.gltf) → 无需转换，仅规范化扩展名即可被观众端加载。
function isNativeGltf(p) {
    return /\.(glb|gltf)$/i.test(p);
}

function execConverter(inputPath, outputPath) {
    return new Promise((resolve, reject) => {
        if (!CONVERTER_COMMAND) {
            // 未配置外部转换器：
            //   · GLB/glTF → 直接透传(复制并规范化为 .glb)，观众端加载正常；
            //   · IFC/STEP/FBX/OBJ 等 → 拒绝。绝不"拷贝改名"把不可渲染文件伪装成 GLB，
            //     否则 model_versions 会被误标 CONVERTED 而观众端加载必崩(静默故障)。
            if (isNativeGltf(inputPath)) {
                return fs.copyFile(inputPath, outputPath, (err) => (err ? reject(err) : resolve({ exitCode: 0, stdout: 'gltf-passthrough', stderr: '' })));
            }
            return reject(new Error(
                `未配置 CONVERTER_COMMAND，无法转换 ${path.extname(inputPath) || '(无扩展名)'} 格式为 GLB。` +
                `请在环境变量设置 CONVERTER_COMMAND (例：IfcConvert {input} {output}，` +
                `或 blender --background --python convert_to_glb.py -- {input} {output}) 后重新上传。`
            ));
        }
        // 命令模板：{input} {output}
        const cmd = CONVERTER_COMMAND.replace(/\{input\}/g, inputPath).replace(/\{output\}/g, outputPath);
        const [program, ...args] = cmd.split(/\s+/);
        const child = spawn(program, args, { stdio: 'pipe' });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => { stdout += d.toString(); });
        child.stderr.on('data', (d) => { stderr += d.toString(); });
        child.on('close', (code) => {
            if (code !== 0) return reject(new Error(`converter exited ${code}: ${stderr || stdout}`));
            resolve({ exitCode: code, stdout, stderr });
        });
        child.on('error', reject);
    });
}

async function claimNextJob(client) {
    const { rows } = await client.query(`
        SELECT id, asset_code, file_uri, file_format, metadata
        FROM model_versions
        WHERE status = 'QUEUED_FOR_CONVERSION'
        ORDER BY created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
    `);
    if (!rows[0]) return null;
    const row = rows[0];
    await client.query(`
        UPDATE model_versions
        SET status = 'CONVERTING', metadata = metadata || $1::jsonb, updated_at = NOW()
        WHERE id = $2
    `, [JSON.stringify({ conversionStartedAt: new Date().toISOString() }), row.id]);
    return row;
}

async function runJob(job) {
    const inputPath = localPathFromUri(job.file_uri);
    if (!inputPath || !fs.existsSync(inputPath)) {
        throw new Error(`input file not found: ${job.file_uri}`);
    }
    const baseDir = path.dirname(inputPath);
    const outputPath = path.join(baseDir, `${path.parse(inputPath).name}.glb`);
    const log = { input: inputPath, output: outputPath, startedAt: new Date().toISOString() };

    await execConverter(inputPath, outputPath);

    if (!fs.existsSync(outputPath)) {
        throw new Error('converter did not produce output file');
    }
    const stats = fs.statSync(outputPath);
    const checksum = crypto.createHash('sha256').update(fs.readFileSync(outputPath)).digest('hex');
    const outputUri = publicUriFromAbs(outputPath);
    log.finishedAt = new Date().toISOString();
    log.fileSizeBytes = stats.size;
    log.checksumSha256 = checksum;

    await q(`
        UPDATE model_versions
        SET status = 'CONVERTED',
            model_ref = $1,
            file_uri = $1,
            file_format = 'glb',
            file_size_bytes = $2,
            checksum_sha256 = $3,
            metadata = metadata || $4::jsonb,
            updated_at = NOW()
        WHERE id = $5
    `, [outputUri, stats.size, checksum, JSON.stringify({ conversionLog: log }), job.id]);

    await q(`
        INSERT INTO audit_log (entity_type, entity_id, action, actor, detail)
        VALUES ('model_version', $1, 'CONVERTED', 'model-converter', $2)
    `, [job.id, JSON.stringify({ inputFormat: job.file_format, outputUri, fileSizeBytes: stats.size })]);

    console.log(`[CONVERTER] ${job.id} ${job.file_format} -> glb OK: ${outputUri}`);
}

async function markFailed(job, err) {
    const message = err?.message || String(err);
    await q(`
        UPDATE model_versions
        SET status = 'FAILED',
            metadata = metadata || $1::jsonb,
            updated_at = NOW()
        WHERE id = $2
    `, [JSON.stringify({ conversionError: message, failedAt: new Date().toISOString() }), job.id]);
    await q(`
        INSERT INTO audit_log (entity_type, entity_id, action, actor, detail)
        VALUES ('model_version', $1, 'CONVERSION_FAILED', 'model-converter', $2)
    `, [job.id, JSON.stringify({ error: message, inputFormat: job.file_format })]);
    console.error(`[CONVERTER] ${job.id} failed: ${message}`);
}

async function processOne() {
    const client = await pool.connect();
    let job = null;
    try {
        await client.query('BEGIN');
        job = await claimNextJob(client);
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
    if (!job) return false;
    try {
        await runJob(job);
    } catch (err) {
        await markFailed(job, err);
    }
    return true;
}

async function loop() {
    ensureDir(MODEL_UPLOAD_ROOT);
    console.log(`[CONVERTER] Started. command=${CONVERTER_COMMAND || '<none — 仅 GLB/glTF 透传；IFC/STEP/FBX 将标记 FAILED>'} poll=${POLL_MS}ms parallel=${PARALLEL}`);
    while (true) {
        try {
            let worked = false;
            for (let i = 0; i < PARALLEL; i++) {
                const didWork = await processOne();
                if (didWork) worked = true;
            }
            if (!worked) await sleep(POLL_MS);
        } catch (err) {
            console.error('[CONVERTER] loop error:', err.message);
            await sleep(POLL_MS);
        }
    }
}

async function shutdown() {
    console.log('\n[CONVERTER] Shutting down...');
    await pool.end();
    process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

loop().catch((err) => {
    console.error('[CONVERTER] fatal:', err);
    process.exit(1);
});
