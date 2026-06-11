import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { FactoryCoreSchema, TYPE_COLOR, TYPE_LIST } from '../data/schema.js';

// Level 4 海量设备：BatchedMesh 承接 (同材质多几何 + 逐实例剔除 + 逐实例色)。
// 同材质下用少量不同几何，验证 BatchedMesh；逐实例颜色用 setColorAt。
// 写入 schema.instanceMap: instanceId -> { deviceId, type }，供拾取反查。
export function buildLevel4Assets({ count = 2000, center = [0, 0], extent = 160 } = {}) {
  const geoms = [
    new THREE.BoxGeometry(2.4, 3.0, 1.8),   // 柜体
    new THREE.BoxGeometry(2.0, 2.2, 2.0),   // 工位
    new THREE.BoxGeometry(2.8, 1.8, 2.2),   // 测试台
  ];
  const totalVerts = geoms.reduce((s, g) => s + g.attributes.position.count, 0);
  const totalIndex = geoms.reduce((s, g) => s + (g.index ? g.index.count : 0), 0);

  const material = new MeshStandardNodeMaterial();
  material.roughness = 0.7;
  material.metalness = 0.12;

  const batched = new THREE.BatchedMesh(count, totalVerts + 64, totalIndex + 128, material);
  batched.name = 'level4-assets';
  const geoIds = geoms.map((g) => batched.addGeometry(g));

  const cols = Math.ceil(Math.sqrt(count));
  const step = extent / cols;
  const x0 = center[0] - extent / 2;
  const z0 = center[1] - extent / 2;
  const m = new THREE.Matrix4();
  const color = new THREE.Color();

  FactoryCoreSchema.instanceMap.clear();
  for (let i = 0; i < count; i += 1) {
    const variant = i % geoms.length;
    const instanceId = batched.addInstance(geoIds[variant]);

    const col = i % cols;
    const row = Math.floor(i / cols);
    m.makeTranslation(x0 + col * step + step * 0.5, 1.5, z0 + row * step + step * 0.5);
    batched.setMatrixAt(instanceId, m);

    const type = TYPE_LIST[i % TYPE_LIST.length];
    color.setHex(TYPE_COLOR[type]);
    batched.setColorAt(instanceId, color);

    const deviceId = `DEV-${String(i + 1).padStart(4, '0')}`;
    FactoryCoreSchema.instanceMap.set(instanceId, { deviceId, type });
  }

  batched.computeBoundingSphere();
  return { mesh: batched, count };
}

// 逐实例高亮：临时变色，到期复原 (演示逐实例变色链路)
export function pulseInstance(batched, instanceId) {
  const meta = FactoryCoreSchema.instanceMap.get(instanceId);
  if (!meta) return;
  batched.setColorAt(instanceId, new THREE.Color(0xf2c66d));
  setTimeout(() => {
    batched.setColorAt(instanceId, new THREE.Color(TYPE_COLOR[meta.type] || 0xc7d6d8));
  }, 700);
}
