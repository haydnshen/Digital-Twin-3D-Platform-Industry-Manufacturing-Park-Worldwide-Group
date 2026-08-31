const M_PER_DEG_LAT = 111320;

// 公开展示站点目录：苏州工业园区 + 德国海外园区（其余城市站点已按需求移除）。
// 两个站点均基于 OpenStreetMap 真实建筑轮廓 + 真实路网生成轻量白模鸟瞰。
// 驾驶舱基线统一用 M kW（兆千瓦）/ M kWh（兆千瓦时）口径：220kV 总降压、园区级大体量。
// 年度累计能源不再单独配置 —— 由日值 × 截至当日天数推导（保证"今日 × 天数 = 年累计"逻辑自洽）。
const SITE_SCENES = {
  'SITE-EAST-01': {
    sceneKey: 'SITE-EAST-01',
    title: '苏州某工业园区',
    description: '苏州某工业园区真实建筑轮廓与路网生成的轻量化白模鸟瞰（数据 © OpenStreetMap 贡献者）。',
    realGeojson: 'fixtures/suzhou-industrial-park.geojson',
    roadsGeojson: 'fixtures/suzhou-industrial-park-roads.geojson',
    deviceCount: 300000, // 接入信号点总数（1500 单体 × 平均 200 点）
    origin: [120.585, 31.298],
    // 底部驾驶舱实时演示基线：220kV 总降 · 园区级负荷（M kW = 兆千瓦）
    // 年累计推导：电力 = powerMkW×24h×天数；燃气/热量/冷量同理（见 overview/cockpit-dock）
    cockpitBaseline: {
      powerMkW: 0.6, powerReactive: 0.962, transformerLoad: 68, gridVoltage: '220kV 总降',
      steamTH: 118, steamPressure: 1.6, steamTemp: 260, waterT: 1850,
      gasNm3h: 9600, energyInstantMkW: 0.75, dailyColdGJ: 2100,
    },
    buildings: [
      ['HQ-01', '总部研发楼', 0, 0, 95, 58, 28],
      ['HQ-02', '综合办公楼', 120, 0, 82, 52, 24],
      ['HQ-03', '中试中心', 230, 0, 110, 64, 20],
      ['HQ-04', '一号联合厂房', 0, 92, 130, 70, 22],
      ['HQ-05', '二号生产厂房', 155, 92, 118, 74, 24],
      ['HQ-06', '动力中心', 305, 92, 54, 48, 14],
      ['HQ-07', '实验楼', 0, 190, 84, 56, 26],
      ['HQ-08', '仓储中心', 112, 190, 112, 62, 13],
      ['HQ-09', '访客中心', 252, 190, 58, 38, 12],
      ['HQ-10', '污水处理站', 330, 190, 48, 34, 8],
    ],
  },
  'SITE-DE-01': {
    sceneKey: 'SITE-DE-01',
    title: '德国海外园区',
    description: '基于 OpenStreetMap 真实建筑轮廓与路网生成的轻量化白模（数据 © OpenStreetMap 贡献者），德国法兰克福一带产业园区实景三维鸟瞰。',
    realGeojson: 'fixtures/germany-overseas-park.geojson',
    roadsGeojson: 'fixtures/germany-overseas-park-roads.geojson',
    deviceCount: 300000, // 接入信号点总数（1500 单体 × 平均 200 点），与苏州口径一致
    origin: [8.535, 50.079],
    // 德国化工/制药基地：高热负荷、高蒸汽消耗（3.6MPa/420°C 化工级蒸汽管网），同样 220kV 总降
    cockpitBaseline: {
      powerMkW: 0.73, powerReactive: 0.958, transformerLoad: 74, gridVoltage: '220kV 总降',
      steamTH: 315, steamPressure: 3.6, steamTemp: 420, waterT: 4200,
      gasNm3h: 26500, energyInstantMkW: 0.91, dailyColdGJ: 3400,
    },
    buildings: [
      ['DE-01', '德国办公楼', 0, 0, 88, 44, 10],
      ['DE-02', '研发中心', 112, 0, 74, 42, 9],
      ['DE-03', '试制车间', 210, 0, 92, 52, 8],
      ['DE-04', '生产大厅', 0, 82, 132, 64, 9],
      ['DE-05', '物流仓库', 160, 82, 104, 58, 7],
      ['DE-06', '公用工程站', 292, 82, 46, 36, 6],
    ],
  },
};

export const DEMO_SITE_DIRECTORY = [
  {
    siteCode: 'SITE-EAST-01',
    name: '苏州某工业园区',
    region: '华东',
    address: '江苏省 · 苏州工业园区',
    lat: 31.298,
    lon: 120.585,
    sceneKey: 'SITE-EAST-01',
    overviewRef: 'demo/site-suzhou-hq',
    keywords: ['苏州', '华东', '总部', '江苏', '真实地图', '工业园区'],
  },
  {
    siteCode: 'SITE-DE-01',
    name: '德国海外园区',
    region: '欧洲',
    address: '德意志联邦共和国 · 海外产业园区',
    lat: 50.079,
    lon: 8.535,
    sceneKey: 'SITE-DE-01',
    overviewRef: 'demo/site-germany-overseas',
    keywords: ['德国', '欧洲', '海外', '化工', '园区'],
  },
];

// ── 年度累计能源推导：日值 × 截至当日天数（年中口径，保证与今日数值逻辑自洽） ──
// 蒸汽焓按 2.8 GJ/t 中低压混合口径；燃气以 万m³ 计（1万m³ = 10^4 Nm³）
export function daysElapsedThisYear(date = new Date()) {
  const start = new Date(date.getFullYear(), 0, 0);
  return Math.floor((date - start) / 86400000);
}

export function deriveYearlyEnergy(baseline = {}, date = new Date()) {
  const days = daysElapsedThisYear(date);
  const b = baseline;
  const electricMkWh = (b.powerMkW || 0) * 24 * days;                  // 兆千瓦时
  const gasWanM3 = (b.gasNm3h || 0) * 24 * days / 10000;              // 万Nm³
  const heatWanGJ = (b.steamTH || 0) * 24 * 2.8 * days / 10000;       // 万GJ
  const coldWanGJ = (b.dailyColdGJ || 0) * days / 10000;              // 万GJ
  const carbonWanT = electricMkWh * 0.057;                            // 万tCO₂e（0.57 t/MWh）
  return { days, electricMkWh, gasWanM3, heatWanGJ, coldWanGJ, carbonWanT };
}

export function getSiteScene(site = {}) {
  const key = site.sceneKey || site.scene_key || site.siteCode || site.site_code || 'SITE-EAST-01';
  return SITE_SCENES[key] || SITE_SCENES[site.siteCode] || SITE_SCENES['SITE-EAST-01'];
}

export function buildSceneGeoJson(scene) {
  const features = scene.buildings.map(([id, name, x, z, w, d, height]) => ({
    type: 'Feature',
    properties: { id, name, height },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        metersToLonLat(scene.origin, x, z),
        metersToLonLat(scene.origin, x + w, z),
        metersToLonLat(scene.origin, x + w, z + d),
        metersToLonLat(scene.origin, x, z + d),
        metersToLonLat(scene.origin, x, z),
      ]],
    },
  }));
  return { type: 'FeatureCollection', note: scene.description, features };
}

// L1 白模数据源：配置了 realGeojson 的站点走"真实园区轻量资产优先、内置合成场景兜底"；
// 其余站点直接用内置合成场景（离线可用，零网络依赖）。roadsUrl 为同源路网图层。
export function getCampusSource(scene) {
  if (scene.realGeojson) {
    return {
      url: `${import.meta.env.BASE_URL}${scene.realGeojson}`,
      roadsUrl: scene.roadsGeojson ? `${import.meta.env.BASE_URL}${scene.roadsGeojson}` : null,
      fallback: buildSceneGeoJson(scene),
    };
  }
  return buildSceneGeoJson(scene);
}

function metersToLonLat([lon0, lat0], x, z) {
  const lat = lat0 + z / M_PER_DEG_LAT;
  const lon = lon0 + x / (M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180));
  return [Number(lon.toFixed(7)), Number(lat.toFixed(7))];
}
