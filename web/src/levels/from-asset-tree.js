import * as THREE from 'three/webgpu';
import { createClayMaterial } from '../materials/clayMaterial.js';
import { buildLevel4Assets } from './level4-assets.js';

// 资产树 → 自动生成白模建筑 + 设备方盒 (真实数据驱动场景)。
// 输入：CSV 文本(列名经语义匹配兼容多种叫法)。
// 输出：{ group(白模建筑), buildings(可拾取), batched(设备), bbox }。

const FIELD_ALIASES = {
  site_code: ['site_code', 'sitecode', '基地', '基地编码', 'site'],
  parent_code: ['parent_code', 'parentcode', '上级', '父级', 'parent'],
  asset_code: ['asset_code', 'assetcode', '资产编码', '设备编码', '设备编号', '编码', '编号', 'code', 'id'],
  name: ['name', '名称', '资产名称', '设备名称'],
  asset_type: ['asset_type', 'assettype', '类型', '资产类型', '设备类型', 'type'],
  level_code: ['level_code', 'level', '层级', '级别', 'default_level'],
};

function splitCsvLine(line) {
  const cells = []; let cur = ''; let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === ',' && !q) { cells.push(cur); cur = ''; }
    else cur += ch;
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

function matchField(header) {
  const h = String(header).trim().toLowerCase();
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    if (aliases.some((a) => a.toLowerCase() === h)) return field;
  }
  return null;
}

export function parseAssetCsv(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]);
  const map = headers.map(matchField);
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    const row = {};
    map.forEach((field, i) => { if (field) row[field] = cells[i] || ''; });
    return row;
  }).filter((r) => r.asset_code);
}

function normLevel(v) {
  const s = String(v || '').trim().toUpperCase();
  if (['SITE', 'PARK', 'BASE', 'CAMPUS', '园区', '基地'].includes(s)) return 'SITE';
  if (['BUILDING', 'WORKSHOP', 'FACTORY', 'PLANT', 'AREA', 'ZONE', '单体', '厂房', '车间', '区域'].includes(s)) return 'BUILDING';
  if (['LINE', 'PRODUCTION_LINE', '产线', '生产线', '工艺线'].includes(s)) return 'LINE';
  if (['COMPONENT', 'PART', '部件', '组件'].includes(s)) return 'COMPONENT';
  return 'DEVICE';
}

function ancestorOfLevel(row, byCode, level) {
  let cur = byCode.get(row.parent_code);
  let guard = 0;
  while (cur && guard++ < 50) {
    if (cur._lvl === level) return cur;
    cur = byCode.get(cur.parent_code);
  }
  return null;
}

// 反推布局：建筑网格排布(按设备数定大小)，设备在所属建筑内栅格排布
export function deriveLayout(rows) {
  const assets = rows.map((r) => ({ ...r, _lvl: normLevel(r.level_code || r.asset_type) }));
  const byCode = new Map(assets.map((a) => [a.asset_code, a]));
  let buildings = assets.filter((a) => a._lvl === 'BUILDING');
  const devices = assets.filter((a) => a._lvl === 'DEVICE' || a._lvl === 'COMPONENT');

  if (!buildings.length) buildings = [{ asset_code: 'IMPORTED-BLD', name: '导入厂房', _lvl: 'BUILDING' }];

  const cols = Math.ceil(Math.sqrt(buildings.length));
  const bInfo = new Map();
  const bMeshes = buildings.map((b, idx) => {
    const kids = devices.filter((d) => d.parent_code === b.asset_code || ancestorOfLevel(d, byCode, 'BUILDING')?.asset_code === b.asset_code);
    const w = clamp(14 + Math.sqrt(Math.max(kids.length, 4)) * 2.2, 14, 44);
    const d = clamp(12 + Math.max(kids.length, 1) * 0.4, 12, 36);
    const h = clamp(10 + Math.min(kids.length, 40) * 0.3, 10, 30);
    const col = idx % cols; const row = Math.floor(idx / cols);
    const pos = [(col - (cols - 1) / 2) * 60, 0, (row - 0.5) * 50];
    const info = { code: b.asset_code, name: b.name || b.asset_code, pos, size: [w, h, d] };
    bInfo.set(b.asset_code, info);
    return info;
  });

  // 设备归位到所属建筑，栅格排布
  const byBuilding = new Map(bMeshes.map((b) => [b.code, []]));
  devices.forEach((dev, i) => {
    const anc = ancestorOfLevel(dev, byCode, 'BUILDING');
    const code = (anc && byBuilding.has(anc.asset_code)) ? anc.asset_code
      : (byBuilding.has(dev.parent_code) ? dev.parent_code : bMeshes[i % bMeshes.length].code);
    byBuilding.get(code).push(dev);
  });

  const devOut = [];
  byBuilding.forEach((list, code) => {
    const b = bInfo.get(code);
    const n = Math.max(list.length, 1);
    const c = Math.ceil(Math.sqrt(n));
    const sx = (b.size[0] * 0.8) / Math.max(c, 1);
    const sz = (b.size[2] * 0.8) / Math.max(Math.ceil(n / c), 1);
    list.forEach((dev, i) => {
      const col = i % c; const row = Math.floor(i / c);
      devOut.push({
        deviceId: dev.asset_code,
        type: dev.asset_type || 'GENERIC_DEVICE',
        position: [b.pos[0] - b.size[0] * 0.4 + col * sx, 1.5, b.pos[2] - b.size[2] * 0.4 + row * sz],
      });
    });
  });

  return { buildings: bMeshes, devices: devOut };
}

export function buildFromAssetTree(text) {
  const rows = parseAssetCsv(text);
  if (!rows.length) return null;
  const layout = deriveLayout(rows);

  const group = new THREE.Group();
  group.name = 'asset-tree-env';
  const clay = createClayMaterial();
  // 厂房半透明，里面生成的设备才看得见
  Object.assign(clay, { transparent: true, opacity: 0.28, depthWrite: false });
  const buildings = [];
  for (const b of layout.buildings) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.size[0], b.size[1], b.size[2]), clay);
    mesh.position.set(b.pos[0], b.size[1] / 2, b.pos[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { level: 'L1', kind: 'building', assetCode: b.code, name: b.name };
    mesh.add(new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color: 0x63e3eb, transparent: true, opacity: 0.5 }),
    ));
    group.add(mesh);
    buildings.push(mesh);
  }

  const level4 = buildLevel4Assets({ devices: layout.devices });
  const bbox = new THREE.Box3().setFromObject(group);
  if (!Number.isFinite(bbox.min.x)) bbox.set(new THREE.Vector3(-100, 0, -100), new THREE.Vector3(100, 30, 100));
  return { group, buildings, batched: level4.mesh, bbox, counts: { buildings: buildings.length, devices: layout.devices.length } };
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
