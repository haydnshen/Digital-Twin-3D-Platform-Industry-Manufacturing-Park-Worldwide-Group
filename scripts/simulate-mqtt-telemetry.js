#!/usr/bin/env node
// ==========================================================================
// MQTT 遥测仿真器
// 数值来自园区模型 (web/src/model/plant-model.mjs 的 rawReadings)，与前端页面同源：
// 每一拍为两个园区的每个编码发布一条消息 (含该编码的全部指标)。
//   topic:   factory/<siteCode>/<code>/telemetry
//   payload: { deviceId, ts, metrics: {...} }   ts = 量化到 10 秒的节拍时刻
// 运行方式：
//   docker cp scripts/simulate-mqtt-telemetry.js iiot_backend:/app/sim.js
//   docker exec -w /app -e EMQX_DASHBOARD_PASSWORD=... -e DEVICE_PASSWORD=... iiot_backend node sim.js
// 停止：docker exec iiot_backend pkill -f simulate-mqtt-telemetry
// 环境变量：DEVICE_PASSWORD / EMQX_DASHBOARD_PASSWORD (必填)，DEVICE_USERNAME，MQTT_URL，EMQX_API，
//           INTERVAL_MS (默认 10000)，CYCLES (0=无限)，PLANT_MODEL (模型路径)
// ==========================================================================

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const mqtt = require('mqtt');

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`[SIM] 缺少环境变量 ${name}，拒绝启动 (不再内置默认口令)`);
    process.exit(1);
  }
  return value;
}

const DEVICE_USERNAME = process.env.DEVICE_USERNAME || 'synth-device-01';
const DEVICE_PASSWORD = requireEnv('DEVICE_PASSWORD');
const EMQX_DASHBOARD_PASSWORD = requireEnv('EMQX_DASHBOARD_PASSWORD');
const MQTT_URL = process.env.MQTT_URL || 'mqtt://localhost:1883';
const EMQX_API = process.env.EMQX_API || 'http://localhost:18083/api/v5';
const INTERVAL_MS = Number(process.env.INTERVAL_MS || 10000);
const CYCLES = Number(process.env.CYCLES || 0); // 0 = 无限循环

async function loadModel() {
  const candidates = process.env.PLANT_MODEL
    ? [process.env.PLANT_MODEL]
    : ['/app/plant-model.mjs', path.resolve(__dirname, '../web/src/model/plant-model.mjs')];
  const file = candidates.find((f) => fs.existsSync(f));
  if (!file) throw new Error(`找不到园区模型: ${candidates.join(', ')}`);
  return import(pathToFileURL(path.resolve(file)).href);
}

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

function publishCycle(client, M) {
  const tick = M.quantize(Date.now());
  const ts = new Date(tick).toISOString();
  const deviceKeys = M.METRICS.map((m) => m.key);
  let sent = 0;
  for (const site of M.SITES) {
    const devices = new Set(site.devices.map((d) => d.code));
    for (const [code, values] of Object.entries(M.rawReadings(site.code, tick))) {
      let keys = ['active_power'];
      if (devices.has(code)) keys = deviceKeys;
      else if (code === site.meterCode) keys = M.SITE_METER_KEYS;
      const metrics = Object.fromEntries(keys.map((k, i) => [k, values[i]]));
      const topic = `factory/${site.code}/${code}/telemetry`;
      client.publish(topic, JSON.stringify({ deviceId: code, ts, metrics }), { qos: 0 }, (err) => {
        if (err) console.error(`[SIM] publish err ${topic}:`, err.message);
      });
      sent++;
    }
  }
  console.log(`[SIM] 已发布 ${sent} 条遥测 @ ${ts}`);
}

async function main() {
  const M = await loadModel();
  const token = await emqxLogin();
  await ensureDeviceUser(token);

  const client = mqtt.connect(MQTT_URL, {
    username: DEVICE_USERNAME,
    password: DEVICE_PASSWORD,
    clientId: `synth-simulator-${Date.now()}`,
    clean: true,
    reconnectPeriod: 5000,
    reconnectOnConnackError: true, // EMQX 重启未就绪时的拒绝不应让客户端永久停摆
  });

  let count = 0;
  let timer = null;
  const run = () => {
    // 断线期间跳过本拍：补发过期数据没有意义
    if (client.connected) {
      publishCycle(client, M);
      count += 1;
    }
    if (CYCLES > 0 && count >= CYCLES) {
      client.end(false, {}, () => console.log('[SIM] 完成指定轮数，退出'));
      return;
    }
    if (INTERVAL_MS <= 0) return;
    // 对齐到 INTERVAL_MS 的整数倍时刻 (+100ms 避免定时器提前触发落到上一拍)
    const now = Date.now();
    timer = setTimeout(run, Math.ceil((now + 1) / INTERVAL_MS) * INTERVAL_MS - now + 100);
  };

  let started = false;
  client.on('connect', () => {
    console.log(`[SIM] 已连接到 ${MQTT_URL}`);
    if (started) return; // 重连不叠加定时器
    started = true;
    run();
  });
  client.on('error', (err) => console.error('[SIM] MQTT error:', err.message));
  client.on('close', () => console.log('[SIM] MQTT connection closed'));

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      clearTimeout(timer);
      client.end(true, {}, () => process.exit(0));
    });
  }
}

main().catch((e) => { console.error('[SIM] fatal:', e.message); process.exit(1); });
