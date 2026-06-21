import * as THREE from 'three';
import { createClayMaterial } from '../materials/clayMaterial.js';

// Level 1 园区宏观：解析 footprint+height geojson，按高度拉伸为干净白模 (clay)。
// 经纬度→局部平面：以包围盒中心为原点，按米/度近似投影 (赤道附近足够，演示用)。
const M_PER_DEG_LAT = 111320;

export async function buildLevel1Env(source = `${import.meta.env.BASE_URL}fixtures/sample-buildings.geojson`) {
  const group = new THREE.Group();
  group.name = 'level1-env';

  // 容错拉取：失败也不抛(否则 main.js 顶层 await 中断、渲染循环不启动 → 黑屏)
  let features = [];
  try {
    if (typeof source === 'string') {
      const res = await fetch(source);
      if (res.ok) features = (await res.json()).features || [];
      else console.warn('[level1] geojson fetch not ok:', res.status, source);
    } else {
      features = source?.features || [];
    }
  } catch (e) {
    console.warn('[level1] geojson load failed:', e.message, source);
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
  const buildings = [];

  for (const f of features) {
    const ring = f.geometry.coordinates[0];
    const shape = new THREE.Shape();
    ring.forEach(([lon, lat], i) => {
      const [x, z] = project(lon, lat);
      if (i === 0) shape.moveTo(x, z);
      else shape.lineTo(x, z);
    });
    const height = Number(f.properties?.height) || 12;
    // 低多边形简化（合并顶点减少 draw call）
    const shapeGeo = new THREE.ShapeGeometry(shape);
    shapeGeo.mergeVertices?.(); // ShapeGeometry 无该方法，这里仅作为占位接口
    const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
    // Extrude 在 XY 平面沿 +Z 拉伸；旋转到 Y 朝上（地面 XZ、高度 Y）
    geo.rotateX(-Math.PI / 2);

    const mesh = new THREE.Mesh(geo, clay);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { level: 'L1', kind: 'building', assetCode: f.properties?.id, name: f.properties?.name };
    group.add(mesh);
    buildings.push(mesh);
  }

  // 包围盒，供相机框选；白模为空时给默认盒，避免相机 NaN
  let bbox = new THREE.Box3().setFromObject(group);
  if (!buildings.length || !Number.isFinite(bbox.min.x)) {
    bbox = new THREE.Box3(new THREE.Vector3(-200, 0, -200), new THREE.Vector3(200, 30, 200));
  }
  return { group, buildings, bbox };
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
