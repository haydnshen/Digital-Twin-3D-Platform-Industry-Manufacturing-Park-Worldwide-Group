#!/usr/bin/env node
// ==========================================================================
// 仿真数据生成器
// 生成 1 个基地 / 5 个单体 / 3 层 / 每层 20 台设备 = 300 台设备
// 输出：
//   - templates/*-template.csv（可人工审阅/替换的真实客户数据表格）
//   - db/seed/synthetic-*.csv
//   - db/seed-synthetic.sql（可直接 psql 执行，亦可经 /api/assets/import/csv 导入）
// ==========================================================================
const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const TEMPLATES_DIR = path.join(PROJECT_ROOT, 'templates');
const SEED_DIR = path.join(PROJECT_ROOT, 'db', 'seed');
const SQL_FILE = path.join(PROJECT_ROOT, 'db', 'seed-synthetic.sql');

const SITE_ID = 'site-synth-01';
const SITE_CODE = 'SITE-SYNTH-01';
const SITE_NAME = '仿真基地-01';
const GATEWAY_CODE = 'GW-SYNTH-01';

const BUILDINGS = 5;
const FLOORS_PER_BUILDING = 3;
const DEVICES_PER_FLOOR = 20;

const DEVICE_TYPES = ['PUMP', 'MOTOR', 'COMPRESSOR', 'FAN', 'GENERIC'];
const METRICS = [
  { name: 'active_power', unit: 'kW', dataType: 'AI', protocol: 'Modbus-TCP', freq: '1m', warnLow: 0, warnHigh: 800, alarmLow: 0, alarmHigh: 1000 },
  { name: 'temperature', unit: 'degC', dataType: 'AI', protocol: 'Modbus-TCP', freq: '1m', warnLow: 0, warnHigh: 70, alarmLow: 0, alarmHigh: 85 },
  { name: 'vibration', unit: 'mm/s', dataType: 'AI', protocol: 'Modbus-TCP', freq: '1m', warnLow: 0, warnHigh: 6, alarmLow: 0, alarmHigh: 10 },
];

const DEMO_MODELS = [
  'models/stations/substation-demo.gltf',
  'models/stations/air-compressor-demo.gltf',
  'models/stations/chiller-demo.gltf',
  'models/stations/thermal-demo.gltf',
  'models/stations/substation-demo.gltf',
];

function pad(n, width = 2) {
  return String(n).padStart(width, '0');
}

function randBetween(min, max) {
  return Math.random() * (max - min) + min;
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function toCsv(rows) {
  if (!rows.length) return '';
  const headers = Object.keys(rows[0]);
  const lines = [headers.join(','), ...rows.map((r) => headers.map((h) => csvCell(r[h])).join(','))];
  return lines.join('\n') + '\n';
}

function sqlTimestamp(date) {
  return date.toISOString().replace('T', ' ').replace('Z', '+00');
}

function stableKey(...parts) {
  return parts
    .filter((p) => p != null && p !== '')
    .join('-')
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .slice(0, 180);
}

// ---------------------------------------------------------------------------
// 生成数据
// ---------------------------------------------------------------------------
const siteRow = {
  site_code: SITE_CODE,
  name: SITE_NAME,
  region: '华东',
  address: '仿真大道 1 号',
  lat: 31.298,
  lon: 120.585,
};

const gatewayRow = {
  site_code: SITE_CODE,
  gateway_code: GATEWAY_CODE,
  name: '仿真基地主网关',
  location: '一号机房',
  status: 'online',
};

const siteSql = `INSERT INTO sites (id, site_code, name, region, address, lat, lon, status, metadata)
VALUES ('${SITE_ID}', '${siteRow.site_code}', '${siteRow.name}', '${siteRow.region}', '${siteRow.address}', ${siteRow.lat}, ${siteRow.lon}, 'active', '{}')
ON CONFLICT (site_code) DO UPDATE SET name=EXCLUDED.name, region=EXCLUDED.region, address=EXCLUDED.address,
    lat=EXCLUDED.lat, lon=EXCLUDED.lon, metadata=EXCLUDED.metadata, updated_at=NOW();`;

const gatewaySql = `INSERT INTO edge_gateways (id, site_id, gateway_code, name, location, status)
VALUES ('${stableKey('gw', SITE_CODE)}', '${SITE_ID}', '${gatewayRow.gateway_code}', '${gatewayRow.name}', '${gatewayRow.location}', 'online')
ON CONFLICT (gateway_code) DO UPDATE SET name=EXCLUDED.name, location=EXCLUDED.location, status=EXCLUDED.status, updated_at=NOW();`;

const assetRows = [];
const assetSqlRows = [];

function addAsset(row) {
  assetRows.push(row);
  assetSqlRows.push(`INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, industry_tags, model_ref, location, status, parameters)
VALUES ('${row.id}', '${SITE_ID}', ${row.parent_id ? `'${row.parent_id}'` : 'NULL'}, '${row.asset_code}', '${row.name}', '${row.asset_type}', '${row.level_code}', ${row.industry_tags ? `'${row.industry_tags}'` : 'NULL'}, ${row.model_ref ? `'${row.model_ref}'` : 'NULL'}, ${row.location ? `'${row.location}'` : 'NULL'}, 'NORMAL', '{}')
ON CONFLICT (asset_code) DO UPDATE SET site_id=EXCLUDED.site_id, name=EXCLUDED.name, asset_type=EXCLUDED.asset_type,
    level_code=EXCLUDED.level_code, model_ref=EXCLUDED.model_ref, location=EXCLUDED.location,
    parameters=EXCLUDED.parameters, updated_at=NOW();`);
}

// Site itself as root asset? Not needed.
for (let b = 1; b <= BUILDINGS; b++) {
  const bCode = `B${pad(b)}`;
  const bId = stableKey('asset', SITE_CODE, bCode);
  addAsset({
    id: bId,
    site_code: SITE_CODE,
    parent_code: '',
    asset_code: bCode,
    name: `单体 ${bCode}`,
    asset_type: 'BUILDING',
    level_code: 'AREA',
    location: `基地 / ${bCode}`,
    model_ref: '',
  });

  for (let f = 1; f <= FLOORS_PER_BUILDING; f++) {
    const fCode = `${bCode}-F${pad(f)}`;
    const fId = stableKey('asset', SITE_CODE, fCode);
    addAsset({
      id: fId,
      site_code: SITE_CODE,
      parent_code: bCode,
      asset_code: fCode,
      name: `${bCode} 楼层 ${pad(f)}`,
      asset_type: 'FLOOR',
      level_code: 'AREA',
      location: `基地 / ${bCode} / F${pad(f)}`,
      model_ref: '',
    });

    for (let d = 1; d <= DEVICES_PER_FLOOR; d++) {
      const dCode = `${fCode}-D${pad(d)}`;
      const dId = stableKey('asset', SITE_CODE, dCode);
      const type = DEVICE_TYPES[(b + f + d) % DEVICE_TYPES.length];
      addAsset({
        id: dId,
        site_code: SITE_CODE,
        parent_code: fCode,
        asset_code: dCode,
        name: `设备 ${dCode}`,
        asset_type: type,
        level_code: 'DEVICE',
        location: `基地 / ${bCode} / F${pad(f)} / D${pad(d)}`,
        model_ref: '',
      });
    }
  }
}

// Map asset_code -> id for parent resolution
const assetIdByCode = Object.fromEntries(assetRows.map((r) => [r.asset_code, r.id]));
const assetUpdateParentSql = assetRows
  .filter((r) => r.parent_code)
  .map((r) => `UPDATE assets SET parent_id = '${assetIdByCode[r.parent_code]}', updated_at = NOW() WHERE asset_code = '${r.asset_code}';`)
  .join('\n');

// ---------------------------------------------------------------------------
// 测点
// ---------------------------------------------------------------------------
const pointRows = [];
const pointSqlRows = [];
let pointIdx = 0;
for (const asset of assetRows) {
  if (asset.level_code !== 'DEVICE') continue;
  for (const m of METRICS) {
    pointIdx++;
    const pCode = `${asset.asset_code}.${m.name}`;
    const pId = stableKey('point', SITE_CODE, pCode);
    const row = {
      asset_code: asset.asset_code,
      point_code: pCode,
      name: `${asset.name} ${m.name}`,
      metric_name: m.name,
      unit: m.unit,
      data_type: m.dataType,
      protocol: m.protocol,
      address_ref: `REG-${pad(pointIdx, 4)}`,
      scale: '1',
      frequency: m.freq,
      warn_low: String(m.warnLow),
      warn_high: String(m.warnHigh),
      alarm_low: String(m.alarmLow),
      alarm_high: String(m.alarmHigh),
    };
    pointRows.push(row);
    pointSqlRows.push(`INSERT INTO telemetry_points
    (id, asset_id, point_code, name, metric_name, unit, data_type, protocol, address_ref, scale, frequency, warn_low, warn_high, alarm_low, alarm_high, quality_rule, attributes)
VALUES ('${pId}', '${asset.id}', '${row.point_code}', '${row.name}', '${row.metric_name}', '${row.unit}', '${row.data_type}', '${row.protocol}', '${row.address_ref}', ${row.scale}, '${row.frequency}', ${row.warn_low}, ${row.warn_high}, ${row.alarm_low}, ${row.alarm_high}, NULL, '{}')
ON CONFLICT (point_code) DO UPDATE SET name=EXCLUDED.name, metric_name=EXCLUDED.metric_name, unit=EXCLUDED.unit,
    warn_low=EXCLUDED.warn_low, warn_high=EXCLUDED.warn_high, alarm_low=EXCLUDED.alarm_low, alarm_high=EXCLUDED.alarm_high,
    attributes=EXCLUDED.attributes, updated_at=NOW();`);
  }
}

// ---------------------------------------------------------------------------
// 专题图层绑定
// ---------------------------------------------------------------------------
const topicRows = [];
const topicSqlRows = [];

// 每个单体挂一个 ENERGY 专题
for (let b = 1; b <= BUILDINGS; b++) {
  const bCode = `B${pad(b)}`;
  const row = {
    site_code: SITE_CODE,
    system_code: 'ENERGY',
    asset_code: bCode,
    semantic_role: 'asset',
    station_kind: 'building',
    segment_code: '',
    route_order: '',
    from_asset_code: '',
    to_asset_code: '',
    flow_direction: '',
    phase: '',
  };
  topicRows.push(row);
  topicSqlRows.push(`INSERT INTO topic_layer_bindings
    (id, site_id, system_code, asset_code, semantic_role, station_kind, segment_code, route_order, from_asset_code, to_asset_code, flow_direction, phase, properties)
VALUES ('${stableKey('topic', SITE_ID, 'ENERGY', bCode)}', '${SITE_ID}', 'ENERGY', '${bCode}', 'asset', 'building', NULL, NULL, NULL, NULL, NULL, NULL, '{}')
ON CONFLICT (id) DO UPDATE SET semantic_role=EXCLUDED.semantic_role, station_kind=EXCLUDED.station_kind,
    properties=EXCLUDED.properties, updated_at=NOW();`);
}

// 单体之间加 ELECTRICAL 电缆段
for (let b = 1; b < BUILDINGS; b++) {
  const fromCode = `B${pad(b)}`;
  const toCode = `B${pad(b + 1)}`;
  const segCode = `ELEC-${fromCode}-${toCode}`;
  const x1 = -80 + (b - 1) * 40;
  const x2 = x1 + 40;
  const route = JSON.stringify([[x1, 1.8, -30], [x1 + 20, 1.8, -20], [x2, 1.8, -10]]).replace(/'/g, "''");
  const row = {
    site_code: SITE_CODE,
    system_code: 'ELECTRICAL',
    asset_code: fromCode,
    semantic_role: 'segment',
    station_kind: '',
    segment_code: segCode,
    route_order: String(b),
    from_asset_code: fromCode,
    to_asset_code: toCode,
    flow_direction: 'outbound',
    phase: 'A/B/C',
  };
  topicRows.push(row);
  topicSqlRows.push(`INSERT INTO topic_layer_bindings
    (id, site_id, system_code, asset_code, semantic_role, station_kind, segment_code, route_order, from_asset_code, to_asset_code, flow_direction, phase, properties)
VALUES ('${stableKey('topic', SITE_ID, 'ELECTRICAL', segCode)}', '${SITE_ID}', 'ELECTRICAL', '${fromCode}', 'segment', NULL, '${segCode}', ${b}, '${fromCode}', '${toCode}', 'outbound', 'A/B/C', '{"route_points":${route}}')
ON CONFLICT (id) DO UPDATE SET semantic_role=EXCLUDED.semantic_role, station_kind=EXCLUDED.station_kind,
    segment_code=EXCLUDED.segment_code, route_order=EXCLUDED.route_order, from_asset_code=EXCLUDED.from_asset_code,
    to_asset_code=EXCLUDED.to_asset_code, flow_direction=EXCLUDED.flow_direction, phase=EXCLUDED.phase,
    properties=EXCLUDED.properties, updated_at=NOW();`);
}

// ---------------------------------------------------------------------------
// 遥测数据（最近 24 小时，每个测点 1 条，让 readiness 通过）
// ---------------------------------------------------------------------------
const telemetrySqlRows = [];
const now = new Date();
for (const p of pointRows) {
  const metric = METRICS.find((m) => m.name === p.metric_name);
  const maxVal = metric.warnHigh * 0.85;
  const minVal = metric.warnLow + (metric.warnHigh * 0.1);
  const value = randBetween(minVal, maxVal).toFixed(2);
  const hoursAgo = randBetween(0, 23);
  const ts = new Date(now.getTime() - hoursAgo * 3600 * 1000);
  const topic = `factory/${p.asset_code}/${p.metric_name}/telemetry`;
  telemetrySqlRows.push(`INSERT INTO telemetry_data (asset_code, point_code, metric_name, metric_value, raw_value, quality, topic, ts)
VALUES ('${p.asset_code}', '${p.point_code}', '${p.metric_name}', ${value}, ${value}, 'GOOD', '${topic}', '${sqlTimestamp(ts)}');`);
}

// ---------------------------------------------------------------------------
// 模型版本（复用现有 demo 模型文件，让 readiness 通过）
// ---------------------------------------------------------------------------
const modelVersionSqlRows = [];
for (let b = 1; b <= BUILDINGS; b++) {
  const bCode = `B${pad(b)}`;
  const modelRef = DEMO_MODELS[(b - 1) % DEMO_MODELS.length];
  const id = `model-synth-${bCode}-v1`;
  modelVersionSqlRows.push(`INSERT INTO model_versions
    (id, supplier_package_id, asset_code, slot_ref, model_ref, file_uri, file_format, file_size_bytes, checksum_sha256, version_label, status, metadata)
VALUES ('${id}', NULL, '${bCode}', '${bCode}-slot', '${modelRef}', '${modelRef}', 'gltf', 2600, 'demo-sha256-${bCode}', 'synth-v1', 'APPROVED', '{"source":"synthetic-seed"}')
ON CONFLICT (id) DO UPDATE SET asset_code=EXCLUDED.asset_code, slot_ref=EXCLUDED.slot_ref, model_ref=EXCLUDED.model_ref,
    file_uri=EXCLUDED.file_uri, file_format=EXCLUDED.file_format, file_size_bytes=EXCLUDED.file_size_bytes,
    checksum_sha256=EXCLUDED.checksum_sha256, version_label=EXCLUDED.version_label, status=EXCLUDED.status,
    metadata=EXCLUDED.metadata, updated_at=NOW();`);
}

// ---------------------------------------------------------------------------
// 写入 CSV
// ---------------------------------------------------------------------------
fs.mkdirSync(TEMPLATES_DIR, { recursive: true });
fs.mkdirSync(SEED_DIR, { recursive: true });

fs.writeFileSync(path.join(TEMPLATES_DIR, 'sites-template.csv'), toCsv([siteRow]));
fs.writeFileSync(path.join(TEMPLATES_DIR, 'assets-template.csv'), toCsv(assetRows.map((r) => ({
  site_code: r.site_code,
  parent_code: r.parent_code,
  asset_code: r.asset_code,
  name: r.name,
  asset_type: r.asset_type,
  level_code: r.level_code,
  industry_tags: r.industry_tags || '',
  location: r.location,
  model_ref: r.model_ref || '',
}))));
fs.writeFileSync(path.join(TEMPLATES_DIR, 'points-template.csv'), toCsv(pointRows));
fs.writeFileSync(path.join(TEMPLATES_DIR, 'topic-bindings-template.csv'), toCsv(topicRows));

fs.writeFileSync(path.join(SEED_DIR, 'synthetic-sites.csv'), toCsv([siteRow]));
fs.writeFileSync(path.join(SEED_DIR, 'synthetic-assets.csv'), toCsv(assetRows.map((r) => ({
  site_code: r.site_code,
  parent_code: r.parent_code,
  asset_code: r.asset_code,
  name: r.name,
  asset_type: r.asset_type,
  level_code: r.level_code,
  industry_tags: r.industry_tags || '',
  location: r.location,
  model_ref: r.model_ref || '',
}))));
fs.writeFileSync(path.join(SEED_DIR, 'synthetic-points.csv'), toCsv(pointRows));
fs.writeFileSync(path.join(SEED_DIR, 'synthetic-topic-bindings.csv'), toCsv(topicRows));

// ---------------------------------------------------------------------------
// 写入 SQL
// ---------------------------------------------------------------------------
const sql = `-- ==========================================================================
-- 合成仿真数据 Seed
-- 1 基地 / 5 单体 / 3 层 / 每层 20 台设备 = 300 台设备
-- 可直接执行：docker exec -i iiot_postgres psql -U iiot_user -d iiot_db < db/seed-synthetic.sql
-- ==========================================================================
BEGIN;

${siteSql}
${gatewaySql}

-- 资产树
${assetSqlRows.join('\n')}

-- 回填 parent_id
${assetUpdateParentSql}

-- 测点
${pointSqlRows.join('\n')}

-- 专题图层绑定
${topicSqlRows.join('\n')}

-- 遥测数据（最近 24h，供 readiness 检查）
${telemetrySqlRows.join('\n')}

-- 模型版本（复用现有 demo 模型文件）
${modelVersionSqlRows.join('\n')}

COMMIT;
`;

fs.writeFileSync(SQL_FILE, sql);

// ---------------------------------------------------------------------------
// 统计
// ---------------------------------------------------------------------------
const deviceCount = assetRows.filter((r) => r.level_code === 'DEVICE').length;
console.log(`[SYNTH] 生成完成：`);
console.log(`  基地：1`);
console.log(`  单体：${BUILDINGS}`);
console.log(`  楼层：${BUILDINGS * FLOORS_PER_BUILDING}`);
console.log(`  设备：${deviceCount}`);
console.log(`  测点：${pointRows.length}`);
console.log(`  专题绑定：${topicRows.length}`);
console.log(`  遥测行：${telemetrySqlRows.length}`);
console.log(`  模型版本：${modelVersionSqlRows.length}`);
console.log(`  输出：`);
console.log(`    ${TEMPLATES_DIR}/*-template.csv`);
console.log(`    ${SEED_DIR}/synthetic-*.csv`);
console.log(`    ${SQL_FILE}`);
