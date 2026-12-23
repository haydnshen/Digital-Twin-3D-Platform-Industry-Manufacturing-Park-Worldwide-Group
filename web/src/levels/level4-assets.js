import * as THREE from 'three/webgpu';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { FactoryCoreSchema, TYPE_COLOR, TYPE_LIST } from '../data/schema.js';

// Level 4 海量设备：BatchedMesh 承接 (同材质多几何 + 逐实例剔除 + 逐实例色)。
// 写入 schema.instanceMap: instanceId -> { deviceId, type }，供拾取反查。
//
// 两种用法：
//   buildLevel4Assets({ devices: [{deviceId,type,position:[x,y,z]}] })  ← 资产树驱动(真实数据)
//   buildLevel4Assets({ count, center, extent })                        ← 演示网格(无数据时)
export function buildLevel4Assets(opts = {}) {
  const devices = Array.isArray(opts.devices) ? opts.devices : genDemoDevices(opts);

  const geoms = [
    new THREE.BoxGeometry(2.4, 3.0, 1.8),
    new THREE.BoxGeometry(2.0, 2.2, 2.0),
    new THREE.BoxGeometry(2.8, 1.8, 2.2),
  ];
  const totalVerts = geoms.reduce((s, g) => s + g.attributes.position.count, 0);
  const totalIndex = geoms.reduce((s, g) => s + (g.index ? g.index.count : 0), 0);

  const material = new MeshStandardNodeMaterial();
  material.roughness = 0.7;
  material.metalness = 0.12;

  const cap = Math.max(devices.length, 1);
  const batched = new THREE.BatchedMesh(cap, totalVerts + 64, totalIndex + 128, material);
  batched.name = 'level4-assets';
  batched.castShadow = true;
  batched.receiveShadow = true;
  const geoIds = geoms.map((g) => batched.addGeometry(g));

  const m = new THREE.Matrix4();
  const color = new THREE.Color();
  FactoryCoreSchema.instanceMap.clear();

  devices.forEach((d, i) => {
    const variant = (hashStr(d.type || '') + i) % geoms.length;
    const instanceId = batched.addInstance(geoIds[variant]);
    const p = d.position || [0, 1.5, 0];
    m.makeTranslation(p[0], p[1] ?? 1.5, p[2]);
    batched.setMatrixAt(instanceId, m);
    const type = d.type && TYPE_COLOR[d.type] ? d.type : (TYPE_LIST[i % TYPE_LIST.length]);
    color.setHex(TYPE_COLOR[type] || 0xc7d6d8);
    batched.setColorAt(instanceId, color);
    FactoryCoreSchema.instanceMap.set(instanceId, { deviceId: d.deviceId || `DEV-${i + 1}`, type });
  });

  batched.computeBoundingSphere();
  return { mesh: batched, count: devices.length };
}

// 演示网格设备 (无上传数据时，默认 300 个降低低端设备压力)
function genDemoDevices({ count = 300, center = [0, 0], extent = 160 } = {}) {
  const cols = Math.ceil(Math.sqrt(count));
  const step = extent / cols;
  const x0 = center[0] - extent / 2;
  const z0 = center[1] - extent / 2;
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    out.push({
      deviceId: `DEV-${String(i + 1).padStart(4, '0')}`,
      type: TYPE_LIST[i % TYPE_LIST.length],
      position: [x0 + col * step + step * 0.5, 1.5, z0 + row * step + step * 0.5],
    });
  }
  return out;
}

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

// 逐实例高亮：临时变色，到期复原
export function pulseInstance(batched, instanceId) {
  const meta = FactoryCoreSchema.instanceMap.get(instanceId);
  if (!meta) return;
  batched.setColorAt(instanceId, new THREE.Color(0xf2c66d));
  setTimeout(() => {
    batched.setColorAt(instanceId, new THREE.Color(TYPE_COLOR[meta.type] || 0xc7d6d8));
  }, 700);
}
