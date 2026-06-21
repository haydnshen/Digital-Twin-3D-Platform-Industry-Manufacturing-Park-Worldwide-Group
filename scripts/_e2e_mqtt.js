// 端到端点亮验证：用 provisionDeviceComm 开出的凭证实际 publish MQTT，确认后端自动入库。
const mqtt = require('mqtt');
const { Client } = require('pg');

const DB = { host: 'postgres', port: 5432, user: 'iiot_user', password: 'iiot_password', database: 'iiot_db' };
const ASSET = 'air_compressor_01';
const METRIC = 'pressure';
const TOPIC = `factory/SITE-EAST-01/${ASSET}/telemetry`;
const VAL = 7.35 + Math.random();

(async () => {
    // 1) 从 DB 取开户凭证(parameters.comm.password)
    const c = new Client(DB);
    await c.connect();
    const row = (await c.query("SELECT parameters->'comm'->>'password' AS pw, parameters->'comm'->>'username' AS un FROM assets WHERE asset_code=$1", [ASSET])).rows[0];
    await c.end();
    if (!row || !row.pw) { console.error('❌ DB 未取到凭证'); process.exit(1); }
    console.log(`凭证: username=${row.un} password=${row.pw.slice(0,4)}***(${row.pw.length}位)`);

    // 2) 用该设备凭证连 EMQX 并 publish
    const client = mqtt.connect('mqtt://emqx:1883', { clientId: ASSET + '-e2e-' + Date.now(), username: row.un, password: row.pw, connectTimeout: 5000 });
    await new Promise((resolve, reject) => {
        client.on('connect', resolve);
        client.on('error', reject);
        setTimeout(() => reject(new Error('connect timeout')), 6000);
    }).catch(e => { console.error('❌ MQTT 连接失败(ACL/凭证不对):', e.message); client.end(true); process.exit(2); });

    const payload = JSON.stringify({ deviceId: ASSET, ts: new Date().toISOString(), metrics: { [METRIC]: VAL } });
    await new Promise((r) => client.publish(TOPIC, payload, { qos: 0 }, r));
    console.log(`✅ 已 publish: ${TOPIC}  ${METRIC}=${VAL}`);
    // qos0：给 EMQX 路由留时间，再优雅断连
    await new Promise((r) => setTimeout(r, 600));
    await new Promise((r) => client.end(false, r));

    // 3) 等 batch ingestor flush，查 telemetry_data
    await new Promise((r) => setTimeout(r, 3500));
    const c2 = new Client(DB);
    await c2.connect();
    const td = (await c2.query("SELECT metric_value, topic, ts FROM telemetry_data WHERE asset_code=$1 AND metric_name=$2 ORDER BY ts DESC LIMIT 3", [ASSET, METRIC])).rows;
    await c2.end();
    console.log('--- telemetry_data 最近3条 ---');
    for (const r of td) console.log(`  ${r.ts.toISOString()}  ${r.metric_value}  topic=${r.topic}`);
    const hit = td.some((r) => Math.abs(Number(r.metric_value) - VAL) < 1e-6 && r.topic === TOPIC);
    console.log('\n=== 端到端点亮结论 ===');
    console.log(hit ? '✅ 设备凭证 publish -> 后端自动入库 成功(一键点亮闭环)' : '❌ 未在 telemetry_data 命中刚发的点');
    process.exit(hit ? 0 : 3);
})().catch(e => { console.error(e.message); process.exit(1); });
