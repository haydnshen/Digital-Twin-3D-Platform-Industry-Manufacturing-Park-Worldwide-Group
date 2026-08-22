#!/usr/bin/env node
// ==========================================================================
// MQTT 遥测仿真器
// 在 backend 容器内运行，持续为合成设备发布遥测，验证 MQTT 摄入链路。
// 运行方式：
//   docker cp scripts/simulate-mqtt-telemetry.js iiot_backend:/app/sim.js
//   docker exec -w /app iiot_backend node sim.js
// 停止：docker exec iiot_backend pkill -f simulate-mqtt-telemetry
// ==========================================================================

const mqtt = require('mqtt');

const BUILDINGS = 5;
const FLOORS_PER_BUILDING = 3;
const DEVICES_PER_FLOOR = 20;
const DEVICE_TYPES = ['PUMP', 'MOTOR', 'COMPRESSOR', 'FAN', 'GENERIC'];
const METRICS = [
  { name: 'active_power', unit: 'kW', min: 50, max: 700 },
  { name: 'temperature', unit: 'degC', min: 25, max: 65 },
  { name: 'vibration', unit: 'mm/s', min: 0.5, max: 5.5 },
];

const DEVICE_USERNAME = process.env.DEVICE_USERNAME || 'synth-device-01';
const DEVICE_PASSWORD = process.env.DEVICE_PASSWORD || 'device_2026';
const MQTT_URL = process.env.MQTT_URL || 'mqtt://localhost:1883';
const EMQX_API = process.env.EMQX_API || 'http://localhost:18083/api/v5';
const EMQX_DASHBOARD_PASSWORD = process.env.EMQX_DASHBOARD_PASSWORD || 'emqx_admin_2026';
const INTERVAL_MS = Number(process.env.INTERVAL_MS || 5000);
const CYCLES = Number(process.env.CYCLES || 0); // 0 = 无限循环

function pad(n) { return String(n).padStart(2, '0'); }
function randBetween(min, max) { return Math.random() * (max - min) + min; }

async function emqxLogin() {
  const res = await fetch(`${EMQX_API}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: EMQX_DASHBOARD_PASSWORD }),
  });
  if (!res.ok) throw new Error(`EMQX login ${res.status}`);
  const { token } = await res.json();
  return token;
}

async function ensureDeviceUser(token) {
  const authId = 'password_based:built_in_database';
  const userRes = await fetch(`${EMQX_API}/authentication/${authId}/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ user_id: DEVICE_USERNAME, password: DEVICE_PASSWORD, is_superuser: false }),
  });
  if (userRes.status === 201 || userRes.status === 409) {
    console.log(`[SIM] MQTT 用户 ${DEVICE_USERNAME} 已就绪`);
  } else {
    throw new Error(`创建用户失败 ${userRes.status}: ${await userRes.text()}`);
  }

  const ruleRes = await fetch(`${EMQX_API}/authorization/sources/built_in_database/rules/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify([{
      username: DEVICE_USERNAME,
      rules: [
        { topic: 'factory/+/+/telemetry', permission: 'allow', action: 'publish', qos: [0, 1, 2], retain: 'all' },
        { topic: 'factory/+/+/+/+/telemetry', permission: 'allow', action: 'publish', qos: [0, 1, 2], retain: 'all' },
      ],
    }]),
  });
  if (ruleRes.status === 204 || ruleRes.status === 201 || ruleRes.status === 409) {
    console.log(`[SIM] MQTT 授权规则已就绪`);
  } else {
    throw new Error(`创建授权规则失败 ${ruleRes.status}: ${await ruleRes.text()}`);
  }
}

function* deviceCodes() {
  for (let b = 1; b <= BUILDINGS; b++) {
    const bCode = `B${pad(b)}`;
    for (let f = 1; f <= FLOORS_PER_BUILDING; f++) {
      const fCode = `${bCode}-F${pad(f)}`;
      for (let d = 1; d <= DEVICES_PER_FLOOR; d++) {
        yield `${fCode}-D${pad(d)}`;
      }
    }
  }
}

function publishCycle(client) {
  const ts = new Date().toISOString();
  let sent = 0;
  for (const assetCode of deviceCodes()) {
    const metrics = {};
    for (const m of METRICS) {
      metrics[m.name] = Number(randBetween(m.min, m.max).toFixed(2));
    }
    // 每条消息只带一个 metric，贴合 3 段通配 topic；后端也支持 metrics 对象。
    for (const m of METRICS) {
      const payload = JSON.stringify({ deviceId: assetCode, ts, metrics: { [m.name]: metrics[m.name] } });
      const topic = `factory/${assetCode}/${m.name}/telemetry`;
      client.publish(topic, payload, { qos: 0 }, (err) => {
        if (err) console.error(`[SIM] publish err ${topic}:`, err.message);
      });
      sent++;
    }
  }
  console.log(`[SIM] 已发布 ${sent} 条遥测 @ ${ts}`);
}

async function main() {
  const token = await emqxLogin();
  await ensureDeviceUser(token);

  const client = mqtt.connect(MQTT_URL, {
    username: DEVICE_USERNAME,
    password: DEVICE_PASSWORD,
    clientId: `synth-simulator-${Date.now()}`,
    clean: true,
    reconnectPeriod: 5000,
  });

  client.on('connect', () => {
    console.log(`[SIM] 已连接到 ${MQTT_URL}`);
    publishCycle(client);
    if (INTERVAL_MS > 0) {
      const timer = setInterval(() => publishCycle(client), INTERVAL_MS);
      if (CYCLES > 0) {
        let count = 1;
        const limited = setInterval(() => {
          count++;
          if (count >= CYCLES) {
            clearInterval(timer);
            clearInterval(limited);
            client.end();
            console.log('[SIM] 完成指定轮数，退出');
          }
        }, INTERVAL_MS);
      }
    }
  });

  client.on('error', (err) => console.error('[SIM] MQTT error:', err.message));
  client.on('close', () => console.log('[SIM] MQTT connection closed'));
}

main().catch((e) => { console.error('[SIM] fatal:', e); process.exit(1); });
