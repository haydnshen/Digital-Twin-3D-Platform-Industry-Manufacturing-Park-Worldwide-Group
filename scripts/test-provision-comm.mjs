// 导入即自动开户 冒烟测试：登录→导入 assets-template.csv→对账(parameters.comm + telemetry_points)
import { readFileSync } from 'node:fs';

const BASE = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:3000';
const ADMIN = process.env.SMOKE_ADMIN || 'super';
const PASS = process.env.SMOKE_PASS || 'Twin@2026';
const CSV_PATH = 'frontend/templates/assets-template.csv';

const log = (...a) => console.log(...a);

async function jpost(path, body, token) {
    const res = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = { _raw: text }; }
    return { status: res.status, json };
}

async function jget(path, token) {
    const res = await fetch(`${BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = { _raw: text }; }
    return { status: res.status, json };
}

// 1) 登录
const login = await jpost('/api/auth/login', { username: ADMIN, password: PASS });
if (login.status !== 200) { console.error('登录失败', login.status, login.json); process.exit(1); }
const token = login.json.token;
log('✅ 登录成功:', login.json.user.username, login.json.user.role);

// 2) 读模板 CSV 并导入
const assetsCsv = readFileSync(CSV_PATH, 'utf8');
const imp = await jpost('/api/assets/import/csv', { assetsCsv, committedBy: 'smoke-test' }, token);
if (imp.status !== 201) { console.error('导入失败', imp.status, imp.json); process.exit(1); }
log('✅ 导入完成:', JSON.stringify(imp.json));

// 3) 对账① 抽查空压机 air_compressor_01 的 parameters.comm
const asset = await jget('/api/assets/air_compressor_01', token);
const comm = asset.json?.asset?.parameters?.comm ?? asset.json?.parameters?.comm;
log('\n--- 对账① air_compressor_01.parameters.comm ---');
if (!comm) {
    log('❌ 未回写 parameters.comm');
} else {
    log('protocol      :', comm.protocol);
    log('endpoint      :', comm.endpoint);
    log('clientId      :', comm.clientId);
    log('username      :', comm.username);
    log('password(脱敏):', comm.password ? `${comm.password.slice(0,4)}***(${comm.password.length}位)` : '(空)');
    log('emqxStatus    :', comm.emqxStatus);
    log('points        :', JSON.stringify(comm.points));
    log('provisionedAt :', comm.provisionedAt);
}

// 4) 对账② telemetry_points 表：查该设备测点
const pts = await jget('/api/points?assetCode=air_compressor_01', token);
const rows = Array.isArray(pts.json) ? pts.json : (pts.json?.items || pts.json?.rows || []);
log('\n--- 对账② telemetry_points (air_compressor_01) ---');
if (!rows.length) {
    log('❌ 未找到测点 (接口返回 status=%s)', pts.status, JSON.stringify(pts.json).slice(0,200));
} else {
    for (const r of rows) log(`  • ${r.point_code}  metric=${r.metric_name}  unit=${r.unit}  protocol=${r.protocol}`);
}

// 汇总
const okComm = !!comm && comm.protocol === 'mqtt' && !!comm.password && comm.password.length >= 16 && Array.isArray(comm.points) && comm.points.length > 0;
const okPts = rows.length > 0;
log('\n=== 结论 ===');
log('parameters.comm 回写正确 :', okComm ? '✅' : '❌');
log('telemetry_points 已建好   :', okPts ? '✅' : '❌');
process.exit(okComm && okPts ? 0 : 2);
