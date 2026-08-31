const M_PER_DEG_LAT = 111320;

// 公开展示站点目录：苏州工业园区 + 德国海外园区（其余城市站点已按需求移除）。
// 两个站点均基于 OpenStreetMap 真实建筑轮廓 + 真实路网生成轻量白模鸟瞰。
const SITE_SCENES = {
  'SITE-EAST-01': {
    sceneKey: 'SITE-EAST-01',
    title: '苏州工业园区',
    description: '基于 OpenStreetMap 真实建筑轮廓与路网生成的轻量化白模（数据 © OpenStreetMap 贡献者），园区产业带实景三维鸟瞰。',
    realGeojson: 'fixtures/suzhou-industrial-park.geojson',
    roadsGeojson: 'fixtures/suzhou-industrial-park-roads.geojson',
    deviceCount: 1200,
    origin: [120.585, 31.298],
    // 年度累计能源演示值：按 1500 栋产业带建筑 + 1200 台设备的制造园区真实体量校准
    energyYear: { electricMWh: 285000, gasKm3: 26000, heatGJ: 1450000, coldGJ: 520000, carbonTCO2e: 176000 },
    // 底部驾驶舱实时演示基线（电力 MW / 蒸汽 t/h 等），按制造园区负荷水平校准
    cockpitBaseline: {
      powerMW: 46, powerReactive: 0.962, transformerLoad: 68,
      steamTH: 118, steamPressure: 1.6, steamTemp: 260, waterT: 1850,
      gasNm3h: 9600, energyInstantMW: 58,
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
    deviceCount: 1800,
    origin: [8.535, 50.079],
    // 年度累计能源演示值：按欧洲大型化工/制药产业园体量校准（年用电近 5 亿 kWh 量级）
    energyYear: { electricMWh: 485000, gasKm3: 41000, heatGJ: 5200000, coldGJ: 850000, carbonTCO2e: 328000 },
    // 底部驾驶舱实时演示基线：化工级园区高热负荷、高蒸汽消耗特征
    cockpitBaseline: {
      powerMW: 78, powerReactive: 0.958, transformerLoad: 74,
      steamTH: 315, steamPressure: 3.6, steamTemp: 420, waterT: 4200,
      gasNm3h: 26500, energyInstantMW: 96,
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
    name: '苏州工业园区',
    region: '华东',
    address: '江苏省苏州市苏州工业园区',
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
