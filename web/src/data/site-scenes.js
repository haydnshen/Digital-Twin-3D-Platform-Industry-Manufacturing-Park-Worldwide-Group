const M_PER_DEG_LAT = 111320;

const SITE_SCENES = {
  'SITE-EAST-01': {
    sceneKey: 'SITE-EAST-01',
    title: '苏州工业园区',
    description: '基于 OpenStreetMap 真实建筑轮廓生成的轻量化白模（数据 © OpenStreetMap 贡献者），园区产业带实景三维鸟瞰。',
    realGeojson: 'fixtures/suzhou-industrial-park.geojson',
    deviceCount: 1200,
    origin: [120.585, 31.298],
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
  'SITE-SOUTH-02': {
    sceneKey: 'SITE-SOUTH-02',
    title: '深圳零部件生产园区',
    description: '零部件制造基地，厂房数量最多、排布密集，用于演示高产能制造场景。',
    deviceCount: 2200,
    origin: [114.0579, 22.5431],
    buildings: Array.from({ length: 24 }, (_, i) => {
      const col = i % 6;
      const row = Math.floor(i / 6);
      const w = 48 + (i % 3) * 10;
      const d = 34 + (i % 4) * 8;
      const h = 12 + (i % 5) * 3;
      const name = i < 18 ? `零部件厂房${i + 1}` : `配套仓储${i - 17}`;
      return [`SZ-${String(i + 1).padStart(2, '0')}`, name, col * 74, row * 62, w, d, h];
    }),
  },
  'SITE-WEST-03': {
    sceneKey: 'SITE-WEST-03',
    title: '成都组装基地',
    description: '组装基地，厂房数量少但单体尺寸大，用于演示总装与大件物流场景。',
    deviceCount: 900,
    origin: [104.0668, 30.5728],
    buildings: [
      ['CD-01', '总装一号大厅', 0, 0, 210, 108, 24],
      ['CD-02', '总装二号大厅', 250, 0, 190, 102, 22],
      ['CD-03', '整机测试大厅', 0, 150, 180, 92, 20],
      ['CD-04', '大件仓库', 225, 150, 150, 86, 16],
      ['CD-05', '办公培训中心', 410, 150, 72, 54, 18],
      ['CD-06', '能源站', 410, 0, 58, 50, 12],
    ],
  },
  'SITE-THAI-04': {
    sceneKey: 'SITE-THAI-04',
    title: '曼谷海外园区',
    description: '功能类似苏州但规模更小，建筑更高，用于演示海外紧凑型园区。',
    deviceCount: 760,
    origin: [100.5018, 13.7563],
    buildings: [
      ['BK-01', '曼谷办公楼', 0, 0, 64, 46, 42],
      ['BK-02', '曼谷研发楼', 86, 0, 58, 42, 38],
      ['BK-03', '中试厂房', 166, 0, 78, 48, 34],
      ['BK-04', '生产厂房', 0, 76, 106, 58, 36],
      ['BK-05', '仓储楼', 132, 76, 72, 48, 30],
      ['BK-06', '动力楼', 224, 76, 44, 36, 24],
      ['BK-07', '访客中心', 0, 154, 48, 32, 22],
    ],
  },
  'SITE-DE-05': {
    sceneKey: 'SITE-DE-05',
    title: '德国海外园区',
    description: '功能类似苏州但规模更小，建筑更扁平，用于演示欧洲基地形态。',
    deviceCount: 650,
    origin: [10.4515, 51.1657],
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
    siteCode: 'SITE-SOUTH-02',
    name: '深圳零部件生产园区',
    region: '华南',
    address: '广东省深圳市示范园区',
    lat: 22.5431,
    lon: 114.0579,
    sceneKey: 'SITE-SOUTH-02',
    overviewRef: 'demo/site-shenzhen-parts',
    keywords: ['深圳', '华南', '广东', '零部件'],
  },
  {
    siteCode: 'SITE-WEST-03',
    name: '成都组装基地',
    region: '西南',
    address: '四川省成都市示范园区',
    lat: 30.5728,
    lon: 104.0668,
    sceneKey: 'SITE-WEST-03',
    overviewRef: 'demo/site-chengdu-assembly',
    keywords: ['成都', '西南', '四川', '组装'],
  },
  {
    siteCode: 'SITE-THAI-04',
    name: '曼谷海外园区',
    region: '东南亚',
    address: '泰国曼谷示范园区',
    lat: 13.7563,
    lon: 100.5018,
    sceneKey: 'SITE-THAI-04',
    overviewRef: 'demo/site-bangkok-compact',
    keywords: ['曼谷', '泰国', '海外', '东南亚'],
  },
  {
    siteCode: 'SITE-DE-05',
    name: '德国海外园区',
    region: '欧洲',
    address: '德国示范园区',
    lat: 51.1657,
    lon: 10.4515,
    sceneKey: 'SITE-DE-05',
    overviewRef: 'demo/site-germany-flat',
    keywords: ['德国', '欧洲', '海外', '扁平'],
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
// 其余站点直接用内置合成场景（离线可用，零网络依赖）。
export function getCampusSource(scene) {
  if (scene.realGeojson) {
    return { url: `${import.meta.env.BASE_URL}${scene.realGeojson}`, fallback: buildSceneGeoJson(scene) };
  }
  return buildSceneGeoJson(scene);
}

function metersToLonLat([lon0, lat0], x, z) {
  const lat = lat0 + z / M_PER_DEG_LAT;
  const lon = lon0 + x / (M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180));
  return [Number(lon.toFixed(7)), Number(lat.toFixed(7))];
}
