// 抓取真实工业园区建筑轮廓 → 生成轻量化白模 GeoJSON（L1 园区鸟瞰数据源）。
// 数据源: OpenStreetMap (Overpass API)，© OpenStreetMap 贡献者 (ODbL)。
// 产物: public/fixtures/suzhou-industrial-park.geojson（纯静态资产，构建期零网络依赖）。
// 用法: node scripts/fetch-park-footprints.mjs
// 轻量化管线: 外圈轮廓 → 1.5m 道格拉斯-普克抽稀 → 坐标量化(5位小数≈1m) →
//             过滤微型附属(<50m²) → 面积分级补全高度 → 按面积截取 TOP N。
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'fixtures', 'suzhou-industrial-park.geojson');

// 苏州工业园区（园区西部产业带）。如需换园区，改 bbox 即可: (south,west,north,east)
const BBOX = '31.2800,120.5550,31.3150,120.6150';
const TOP_N = 1500;          // 按面积保留的最大建筑数
const SIMPLIFY_M = 1.5;      // 抽稀容差（米）
const MIN_AREA_M2 = 50;      // 微型附属房过滤阈值
const MAX_HEIGHT = 120;      // 异常高度截断

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy || 'http://127.0.0.1:10809';
const QUERY = `[out:json][timeout:60];way["building"](${BBOX});out tags geom;`;

function curlFetch(url, body) {
  const attempts = [
    ['--ssl-no-revoke'],                       // Windows schannel 吊销检查离线 → 跳过
    ['--ssl-no-revoke', '-x', PROXY],          // 直连被Reset时走本地代理
  ];
  for (const args of attempts) {
    try {
      return execFileSync('curl', ['-sS', '-m', '90', ...args, '-o', '-', '-w', '%{http_code}', url, '--data-urlencode', `data=${body}`], { maxBuffer: 256 * 1024 * 1024 });
    } catch (e) {
      console.warn(`  curl 失败(${args.join(' ')}): ${e.status ?? e.message}`);
    }
  }
  throw new Error('所有网络路径均失败');
}

// execFileSync 带 -w 会把状态码追加在 stdout 末尾 → 分离
function fetchOverpass() {
  for (const ep of ENDPOINTS) {
    console.log(`抓取 ${ep} ...`);
    try {
      const raw = curlFetch(ep, QUERY);
      const m = String(raw).match(/(\d{3})$/);
      const code = m ? m[1] : '000';
      const body = Buffer.from(raw).subarray(0, raw.length - 4);
      if (code === '200') return JSON.parse(body.toString('utf8'));
      console.warn(`  HTTP ${code}，换下一个源`);
    } catch (e) {
      console.warn(`  ${e.message}`);
    }
  }
  throw new Error('Overpass 全部端点不可用');
}

// ── 几何工具 ────────────────────────────────────────────────────────────────
const R = Math.PI / 180;
const metersPerDeg = (lat) => 111320 * Math.cos(lat * R);

const M_PER_DEG = 111320;

function ringAreaM2(ring, mLon) {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = ring[i]; const [x2, y2] = ring[i + 1];
    a += (x1 * mLon) * (y2 * M_PER_DEG) - (x2 * mLon) * (y1 * M_PER_DEG);
  }
  return Math.abs(a / 2);
}

// 闭合环抽稀：首尾重合会使经典 DP 退化(零长度弦) → 取距起点最远点作第二锚点，分两段抽稀
function dpSimplifyRing(points, tolM, mLon) {
  if (points.length <= 5) return points;
  const [x0, y0] = points[0];
  let far = 1, maxD = -1;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [px, py] = points[i];
    const d = Math.hypot((px - x0) * mLon, (py - y0) * M_PER_DEG);
    if (d > maxD) { maxD = d; far = i; }
  }
  const keep = new Uint8Array(points.length);
  keep[0] = keep[far] = keep[points.length - 1] = 1;
  const distToSeg = (p, s, e) => {
    const [x1, y1] = points[s]; const [x2, y2] = points[e];
    const dx = (x2 - x1) * mLon, dy = (y2 - y1) * M_PER_DEG;
    const len = Math.hypot(dx, dy);
    if (!len) return Math.hypot((p[0] - x1) * mLon, (p[1] - y1) * M_PER_DEG);
    return Math.abs(dy * (p[0] - x1) * mLon - dx * (p[1] - y1) * M_PER_DEG) / len;
  };
  const stack = [[0, far], [far, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    if (e - s < 2) continue;
    let mid = -1, best = -1;
    for (let i = s + 1; i < e; i += 1) {
      const d = distToSeg(points[i], s, e);
      if (d > best) { best = d; mid = i; }
    }
    if (best > tolM && mid > 0) { keep[mid] = 1; stack.push([s, mid], [mid, e]); }
  }
  return points.filter((_, i) => keep[i]);
}

const q5 = (v) => Number(v.toFixed(5));

// 高度优先级: OSM height 标签 → building:levels×3.2 → 按占地面积分级估算(工业建筑经验值)
function estimateHeight(tags, areaM2) {
  const h = parseFloat(tags.height);
  if (Number.isFinite(h) && h > 0) return Math.min(h, MAX_HEIGHT);
  const lv = parseFloat(tags['building:levels']);
  if (Number.isFinite(lv) && lv > 0) return Math.min(lv * 3.2, MAX_HEIGHT);
  if (areaM2 >= 8000) return 14;
  if (areaM2 >= 3000) return 11;
  if (areaM2 >= 1000) return 9;
  if (areaM2 >= 300) return 7;
  return 5;
}

function main() {
  const data = fetchOverpass();
  const els = (data.elements || []).filter((e) => e.type === 'way' && Array.isArray(e.geometry) && e.geometry.length >= 4);
  console.log(`原始建筑: ${els.length}`);

  const lats = els.flatMap((e) => [e.geometry[0].lat, e.geometry[e.geometry.length - 1].lat]);
  const cLat = lats.reduce((a, b) => a + b, 0) / lats.length;
  const mLat = metersPerDeg(cLat);

  const out = [];
  for (const e of els) {
    let ring = e.geometry.map((p) => [p.lon, p.lat]);
    // 闭合（OSM way 首尾隐式闭合）
    const [fx, fy] = ring[0]; const [lx, ly] = ring[ring.length - 1];
    if (fx !== lx || fy !== ly) ring.push([fx, fy]);
    ring = dpSimplifyRing(ring, SIMPLIFY_M, mLat);
    if (ring.length < 4) continue;
    const area = ringAreaM2(ring, mLat);
    if (area < MIN_AREA_M2) continue;
    const tags = e.tags || {};
    out.push({
      type: 'Feature',
      properties: { id: `w${e.id}`, name: tags.name || '', height: Math.round(estimateHeight(tags, area) * 10) / 10 },
      geometry: { type: 'Polygon', coordinates: [ring.map(([lon, lat]) => [q5(lon), q5(lat)])] },
      _area: area,
    });
  }
  out.sort((a, b) => b._area - a._area);
  const kept = out.slice(0, TOP_N);
  for (const f of kept) delete f._area;

  const fc = {
    type: 'FeatureCollection',
    note: `苏州工业园区真实建筑轮廓白模数据。来源 © OpenStreetMap 贡献者 (ODbL)，经抽稀/量化/高度分级轻量化处理，生成于 ${new Date().toISOString().slice(0, 10)}。`,
    features: kept,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(fc));
  const kb = (JSON.stringify(fc).length / 1024).toFixed(0);
  console.log(`产出 ${kept.length} 栋建筑 → ${OUT}`);
  console.log(`文件大小: ${kb} KB（gzip 后约为 1/4）`);
}

main();
