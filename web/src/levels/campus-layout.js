// 园区几何的纯计算部分(无 three 依赖)：投影、取景范围、5 个车间建筑的确定性选取。
const M_PER_DEG_LAT = 111320;

export function projectCampus(features) {
  let minLon = Infinity; let maxLon = -Infinity; let minLat = Infinity; let maxLat = -Infinity;
  for (const f of features) {
    for (const [lon, lat] of f.geometry.coordinates[0]) {
      minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
    }
  }
  const cLon = (minLon + maxLon) / 2;
  const cLat = (minLat + maxLat) / 2;
  const mx = M_PER_DEG_LAT * Math.cos((cLat * Math.PI) / 180);
  // 北向对应场景 -Z(与常见地图上北下南一致)
  return (lon, lat) => [(lon - cLon) * mx, -(lat - cLat) * M_PER_DEG_LAT];
}

export function buildingMeta(features, project) {
  return features.map((f, index) => {
    const ring = f.geometry.coordinates[0].map(([lon, lat]) => project(lon, lat));
    let area = 0; let x = 0; let z = 0;
    let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
    for (let i = 0; i < ring.length; i += 1) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      area += ax * bz - bx * az;
      minX = Math.min(minX, ax); maxX = Math.max(maxX, ax); minZ = Math.min(minZ, az); maxZ = Math.max(maxZ, az);
    }
    x = (minX + maxX) / 2; z = (minZ + maxZ) / 2;
    return {
      index,
      code: String(f.properties?.id ?? `b${index}`),
      height: Number(f.properties?.height) || 12,
      area: Math.abs(area) / 2,
      x, z,
      radius: Math.hypot(maxX - minX, maxZ - minZ) / 2,
      ring,
    };
  });
}

// 取景范围：建筑中心的中位数 + 分位半径，避免边缘零星建筑把画面拉偏
export function robustFrame(metas) {
  const xs = metas.map((m) => m.x).sort((a, b) => a - b);
  const zs = metas.map((m) => m.z).sort((a, b) => a - b);
  const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
  const x = q(xs, 0.5);
  const z = q(zs, 0.5);
  const r = Math.max(120, 1.15 * Math.max(q(xs, 0.92) - x, x - q(xs, 0.08), q(zs, 0.92) - z, z - q(zs, 0.08)));
  return { x, z, r };
}

// 在取景中心附近挑 5 栋占地最大且彼此拉开距离的真实建筑；结果按占地从大到小
export function pickWorkshopBuildings(metas, frame = robustFrame(metas), count = 5) {
  const order = [...metas].sort((a, b) => b.area - a.area || a.code.localeCompare(b.code));
  for (let reach = 0.55; ; reach += 0.12) {
    for (let gap = 0.17; gap >= 0.08; gap -= 0.03) {
      const picked = [];
      for (const m of order) {
        if (Math.hypot(m.x - frame.x, m.z - frame.z) > frame.r * reach) continue;
        if (picked.some((p) => Math.hypot(p.x - m.x, p.z - m.z) < frame.r * gap)) continue;
        picked.push(m);
        if (picked.length === count) return picked;
      }
    }
    if (reach > 2) return order.slice(0, count);
  }
}
