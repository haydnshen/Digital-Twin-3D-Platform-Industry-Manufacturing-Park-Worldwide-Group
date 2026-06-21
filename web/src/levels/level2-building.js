import * as THREE from 'three';
import { createClayMaterial } from '../materials/clayMaterial.js';

// Level 2 · 单体建筑楼层剖分
// 根据建筑 footprint (geojson polygon ring) 与楼层数生成可拾取的楼层体块，
// 支持 exploded view 与聚焦到某一层后进入 Level 3。
export function buildBuildingLevels({
  footprint = [],
  floors = 4,
  floorHeight = 3.6,
  assetCode = 'BUILDING',
  name = '单体建筑',
} = {}) {
  const group = new THREE.Group();
  group.name = 'level2-building';

  // 若 footprint 为空，生成默认矩形
  let ring = footprint;
  if (!Array.isArray(ring) || ring.length < 4) {
    ring = [[-20, -15], [20, -15], [20, 15], [-20, 15], [-20, -15]];
  }

  const shape = new THREE.Shape();
  ring.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, z);
    else shape.lineTo(x, z);
  });

  const clay = createClayMaterial();
  const floorMeshes = [];

  for (let i = 0; i < floors; i += 1) {
    const geo = new THREE.ExtrudeGeometry(shape, { depth: floorHeight, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, clay.clone());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.y = i * (floorHeight + 0.4); // 0.4m 间隙做 exploded view
    mesh.userData = {
      level: 'L2',
      kind: 'floor',
      floorIndex: i,
      assetCode,
      name: `${name} · ${i + 1}F`,
    };
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: 0x63e3eb, transparent: true, opacity: 0.35 }),
    );
    mesh.add(edges);
    group.add(mesh);
    floorMeshes.push(mesh);
  }

  const bbox = new THREE.Box3().setFromObject(group);
  return { group, floors: floorMeshes, bbox, floorCount: floors };
}

// 高亮楼层
export function highlightFloor(mesh, active = true) {
  if (!mesh) return;
  const target = active ? 0x5eead4 : 0xffffff;
  mesh.material.color.setHex(target);
}
