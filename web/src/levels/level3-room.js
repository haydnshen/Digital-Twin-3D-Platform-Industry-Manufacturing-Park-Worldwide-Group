import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { TYPE_COLOR, TYPE_LIST } from '../data/schema.js';

// Level 3 · 楼层/房间级：在指定 footprint 内生成房间网格与关键设备点位。
// 房间用半透明地面色块表示；设备用小型 BatchedMesh 表示。
export function buildRoomLevel({
  footprint = [],
  floorIndex = 1,
  rooms = [],
  devices = [],
  assetCode = 'FLOOR',
  name = '楼层',
} = {}) {
  const group = new THREE.Group();
  group.name = 'level3-room';

  let ring = footprint;
  if (!Array.isArray(ring) || ring.length < 4) {
    ring = [[-20, -15], [20, -15], [20, 15], [-20, 15], [-20, -15]];
  }

  // 楼层地面
  const shape = new THREE.Shape();
  ring.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, z);
    else shape.lineTo(x, z);
  });
  const floorGeo = new THREE.ShapeGeometry(shape);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new MeshStandardNodeMaterial({
    color: 0x1a2e33,
    roughness: 0.9,
    metalness: 0.05,
    transparent: true,
    opacity: 0.85,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.receiveShadow = true;
  floorMesh.userData = { level: 'L3', kind: 'floor-slab', assetCode, name };
  group.add(floorMesh);

  // 房间色块
  const roomMeshes = [];
  for (const r of rooms) {
    if (!r.ring || r.ring.length < 4) continue;
    const rs = new THREE.Shape();
    r.ring.forEach(([x, z], i) => {
      if (i === 0) rs.moveTo(x, z);
      else rs.lineTo(x, z);
    });
    const rg = new THREE.ShapeGeometry(rs);
    rg.rotateX(-Math.PI / 2);
    const rm = new THREE.Mesh(
      rg,
      new MeshStandardNodeMaterial({
        color: r.color || 0x2a5f66,
        transparent: true,
        opacity: 0.55,
      }),
    );
    rm.position.y = 0.05;
    rm.userData = { level: 'L3', kind: 'room', roomCode: r.code, name: r.name, assetCode: r.assetCode };
    group.add(rm);
    roomMeshes.push(rm);
  }

  // 设备 BatchedMesh
  const devs = Array.isArray(devices) && devices.length ? devices : genDemoRoomDevices(ring, floorIndex);
  const geoms = [new THREE.BoxGeometry(1.2, 1.2, 1.2), new THREE.CylinderGeometry(0.5, 0.5, 1.2, 16)];
  const totalVerts = geoms.reduce((s, g) => s + g.attributes.position.count, 0);
  const totalIndex = geoms.reduce((s, g) => s + (g.index ? g.index.count : 0), 0);
  const material = new MeshStandardNodeMaterial();
  material.roughness = 0.7;
  material.metalness = 0.2;
  const batched = new THREE.BatchedMesh(Math.max(devs.length, 1), totalVerts + 64, totalIndex + 128, material);
  batched.name = 'level3-devices';
  batched.castShadow = true;
  const geoIds = geoms.map((g) => batched.addGeometry(g));

  const m = new THREE.Matrix4();
  const color = new THREE.Color();
  batched.userData.deviceMap = new Map();
  devs.forEach((d, i) => {
    const variant = i % geoms.length;
    const instanceId = batched.addInstance(geoIds[variant]);
    const p = d.position || [0, 0.6, 0];
    m.makeTranslation(p[0], p[1], p[2]);
    batched.setMatrixAt(instanceId, m);
    const type = d.type && TYPE_COLOR[d.type] ? d.type : TYPE_LIST[i % TYPE_LIST.length];
    color.setHex(TYPE_COLOR[type] || 0xc7d6d8);
    batched.setColorAt(instanceId, color);
    batched.userData.deviceMap.set(instanceId, { deviceId: d.deviceId || `ROOM-DEV-${i + 1}`, type, name: d.name || d.deviceId });
  });
  batched.computeBoundingSphere();
  group.add(batched);

  const bbox = new THREE.Box3().setFromObject(group);
  return { group, floorMesh, rooms: roomMeshes, batched, bbox };
}

function genDemoRoomDevices(ring, floorIndex) {
  // 在 footprint 包围盒内随机撒 12 个设备
  const xs = ring.map(([x]) => x);
  const zs = ring.map(([, z]) => z);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const out = [];
  for (let i = 0; i < 12; i += 1) {
    out.push({
      deviceId: `F${floorIndex}-DEV-${String(i + 1).padStart(2, '0')}`,
      type: TYPE_LIST[i % TYPE_LIST.length],
      position: [minX + (maxX - minX) * (0.15 + 0.7 * Math.random()), 0.6, minZ + (maxZ - minZ) * (0.15 + 0.7 * Math.random())],
    });
  }
  return out;
}

export function pulseRoomDevice(batched, instanceId) {
  const meta = batched?.userData?.deviceMap?.get(instanceId);
  if (!meta) return;
  batched.setColorAt(instanceId, new THREE.Color(0xf2c66d));
  setTimeout(() => {
    batched.setColorAt(instanceId, new THREE.Color(TYPE_COLOR[meta.type] || 0xc7d6d8));
  }, 700);
}
