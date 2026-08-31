import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createClayMaterial } from '../materials/clayMaterial.js';

// Level 1 园区宏观：footprint+height geojson → 全部建筑合并为单一 BufferGeometry（1 次 draw call）。
// 每顶点携带 aBldg 建筑索引，拾取时 face→索引反查元数据，合并渲染同时保留逐栋选中/聚焦能力。
// 经纬度→局部平面：以包围盒中心为原点，按米/度近似投影 (演示用)。
const M_PER_DEG_LAT = 111320;

async function loadFeatures(source) {
  if (!source) return [];
  if (typeof source === 'string') {
    const res = await fetch(source);
    if (!res.ok) { console.warn('[level1] geojson fetch not ok:', res.status, source); return []; }
    return (await res.json()).features || [];
  }
  return source.features || [];
}

// 路网渲染：全部道路合并为单个 LineSegments（1 次 draw call），贴地微抬避免 z-fighting。
// 道路只在深色模式下作为浅色"蓝图线"呈现，为鸟瞰图提供园区肌理与方位感。
function buildRoadLayer(roadFeatures, project) {
  const positions = [];
  for (const f of roadFeatures) {
    if (f.geometry?.type !== 'LineString') continue;
    const pts = f.geometry.coordinates.map(([lon, lat]) => project(lon, lat));
    for (let i = 0; i < pts.length - 1; i += 1) {
      positions.push(pts[i][0], 0.12, pts[i][1], pts[i + 1][0], 0.12, pts[i + 1][1]);
    }
  }
  if (!positions.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  const mat = new THREE.LineBasicMaterial({ color: 0x4a7d94, transparent: true, opacity: 0.55 });
  const lines = new THREE.LineSegments(geo, mat);
  lines.name = 'park-roads';
  lines.userData = { kind: 'roads' };
  return lines;
}

// source: FeatureCollection | {url, fallback} | {features}
export async function buildLevel1Env(source) {
  const group = new THREE.Group();
  group.name = 'level1-env';

  // 容错拉取：失败也不抛(否则 main.js 顶层 await 中断、渲染循环不启动 → 黑屏)。
  // 真实园区数据缺失/加载失败时降级到内置合成场景。
  let features = [];
  try {
    features = await loadFeatures(source?.url ?? source);
  } catch (e) {
    console.warn('[level1] geojson load failed:', e.message, source?.url ?? '');
  }
  if (!features.length && source?.fallback) {
    try { features = await loadFeatures(source.fallback); } catch { /* 兜底也失败则给空场景默认盒 */ }
  }

  // 计算中心经纬度
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const f of features) {
    for (const [lon, lat] of f.geometry.coordinates[0]) {
      minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
    }
  }
  const cLon = (minLon + maxLon) / 2;
  const cLat = (minLat + maxLat) / 2;
  const mPerDegLon = M_PER_DEG_LAT * Math.cos((cLat * Math.PI) / 180);
  const project = (lon, lat) => [(lon - cLon) * mPerDegLon, (lat - cLat) * M_PER_DEG_LAT];

  const clay = createClayMaterial();
  const meta = [];   // 逐栋元数据：{ assetCode, name, height, center, footprint }
  const geos = [];

  for (const f of features) {
    const ring = f.geometry.coordinates[0];
    const shape = new THREE.Shape();
    const projected = ring.map(([lon, lat]) => project(lon, lat));
    projected.forEach(([x, z], i) => {
      if (i === 0) shape.moveTo(x, z);
      else shape.lineTo(x, z);
    });
    const height = Number(f.properties?.height) || 12;
    // Extrude 在 XY 平面沿 +Z 拉伸；旋转到 Y 朝上（地面 XZ、高度 Y）
    const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
    geo.rotateX(-Math.PI / 2);
    const idx = meta.length;
    const ids = new Float32Array(geo.attributes.position.count).fill(idx);
    geo.setAttribute('aBldg', new THREE.BufferAttribute(ids, 1));
    geo.computeBoundingBox();
    const center = new THREE.Vector3();
    geo.boundingBox.getCenter(center);
    center.y = height / 2;
    meta.push({
      assetCode: String(f.properties?.id ?? `b${idx}`),
      name: f.properties?.name || '',
      height,
      center,
      footprint: projected,
      radius: Math.max(20, ...projected.map(([x, z]) => Math.hypot(x - center.x, z - center.z))),
    });
    geos.push(geo);
  }

  let buildings = [];
  if (geos.length) {
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, clay);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { kind: 'building-batched', meta };
    group.add(mesh);
    buildings = [mesh];
  }

  // 路网图层：与建筑共用同一投影中心；失败不阻断主流程
  try {
    const roadFeatures = await loadFeatures(source?.roadsUrl);
    if (roadFeatures.length) {
      const roads = buildRoadLayer(roadFeatures, project);
      if (roads) group.add(roads);
    }
  } catch (e) {
    console.warn('[level1] 路网加载失败（忽略）:', e.message);
  }

  // 包围盒，供相机框选；白模为空时给默认盒，避免相机 NaN。
  // 真实园区 bbox 常被边缘零星建筑拉偏/拉大 → 用建筑中心的中位数+分位半径做鲁棒取景盒
  let bbox = new THREE.Box3().setFromObject(group);
  if (meta.length >= 8) {
    const xs = meta.map((m) => m.center.x).sort((a, b) => a - b);
    const zs = meta.map((m) => m.center.z).sort((a, b) => a - b);
    const pick = (arr, q) => arr[Math.min(arr.length - 1, Math.floor(arr.length * q))];
    const cx = pick(xs, 0.5);
    const cz = pick(zs, 0.5);
    const rx = Math.max(Math.abs(pick(xs, 0.92) - cx), Math.abs(pick(xs, 0.08) - cx)) * 1.15;
    const rz = Math.max(Math.abs(pick(zs, 0.92) - cz), Math.abs(pick(zs, 0.08) - cz)) * 1.15;
    const r = Math.max(rx, rz, 120);
    bbox = new THREE.Box3(new THREE.Vector3(cx - r, 0, cz - r), new THREE.Vector3(cx + r, 40, cz + r));
  }
  if (!buildings.length || !Number.isFinite(bbox.min.x)) {
    bbox = new THREE.Box3(new THREE.Vector3(-200, 0, -200), new THREE.Vector3(200, 30, 200));
  }
  return { group, buildings, meta, buildingCount: meta.length, bbox };
}

// 让相机框住整个包围盒
export function fitCameraToBox(camera, controls, box, offset = 1.4) {
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxSize = Math.max(size.x, size.y, size.z);
  const dist = (maxSize / (2 * Math.tan((camera.fov * Math.PI) / 360))) * offset;
  camera.position.set(center.x + dist * 0.8, center.y + dist * 0.7, center.z + dist * 0.8);
  camera.near = Math.max(0.1, dist / 100);
  camera.far = dist * 12;
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();
}
