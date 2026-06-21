export const TOPIC_LAYER_DEFS = {
  ELECTRICAL: {
    title: '电力专题',
    color: 0x67e8f9,
    unitFocus: ['kW', 'kWh', 'A', 'V', 'Hz'],
    stationLinks: [{ code: 'SUBSTATION-01', name: '总变电站', kind: 'substation' }],
    metrics: ['总负荷 8.6MW', '功率因数 0.96', '告警 2', '主干 6 段'],
  },
  THERMAL: {
    title: '热网专题',
    color: 0xf59e0b,
    unitFocus: ['m3/h', 'C', 'MPa', 'GJ'],
    stationLinks: [{ code: 'HEAT-EX-01', name: '换热站', kind: 'thermal-station' }],
    metrics: ['供温 82C', '回温 56C', '压差 0.28MPa', '管段 8 段'],
  },
  ENERGY: {
    title: '能源管理',
    color: 0x4ade80,
    unitFocus: ['kWh', 'm3', 't', 'kgCO2', 'CNY'],
    stationLinks: [
      { code: 'AIR-STATION-01', name: '空压机站', kind: 'air-compressor-station' },
      { code: 'CHILLER-01', name: '制冷机站', kind: 'chiller-station' },
    ],
    metrics: ['今日 128.6MWh', '峰值 9.4MW', '成本 10.8万', '碳排 76.2t'],
  },
  SAFETY: {
    title: '安全与应急',
    color: 0xf43f5e,
    unitFocus: ['ppm', '%LEL', 'mg/m3'],
    stationLinks: [
      { code: 'SAFETY-FENCE-01', name: 'B区电子围栏', kind: 'safety-fence' },
      { code: 'CONFINED-SPACE-01', name: '受限空间 A1', kind: 'confined-space' },
    ],
    metrics: ['围栏 2', '作业票 1', '气体点 4', '应急通道 3'],
  },
};

export const STATION_PANEL_DEFS = {
  substation: {
    title: '变电站三维站房',
    modelHint: '变压器 / 高压柜 / 低压柜 / 母线',
    metrics: ['10kV', '8.6MW', '0.96 PF', '49.98Hz', '42C'],
    rows: [['电压', '10.2 kV'], ['电流', '486 A'], ['有功功率', '8.6 MW'], ['无功功率', '1.8 Mvar'], ['功率因数', '0.96']],
  },
  'thermal-station': {
    title: '换热站三维站房',
    modelHint: '换热器 / 循环泵 / 补水泵 / 阀组',
    metrics: ['82C', '56C', '0.28MPa', '320m3/h', '18.4GJ'],
    rows: [['供温', '82 C'], ['回温', '56 C'], ['压力', '0.28 MPa'], ['流量', '320 m3/h'], ['热量', '18.4 GJ']],
  },
  'air-compressor-station': {
    title: '空压机站三维站房',
    modelHint: '空压机 / 干燥机 / 储气罐 / 主管',
    metrics: ['0.72MPa', '860m3/min', '6.2kW/(m3/min)', '78%', '2 WARN'],
    rows: [['供气压力', '0.72 MPa'], ['供气流量', '860 m3/min'], ['比功率', '6.2 kW/(m3/min)'], ['加载率', '78%'], ['排气温度', '86 C']],
  },
  'chiller-station': {
    title: '制冷机站三维站房',
    modelHint: '冷水机组 / 冷冻泵 / 冷却泵 / 冷却塔',
    metrics: ['COP 5.1', '7/12C', '32/37C', '1.6MW', 'NORMAL'],
    rows: [['COP', '5.1'], ['冷冻水供回温', '7 / 12 C'], ['冷却水供回温', '32 / 37 C'], ['主机功率', '1.6 MW'], ['泵频率', '42 Hz']],
  },
  'safety-fence': {
    title: '电子围栏',
    modelHint: '周界 / 越界检测 / 报警柱',
    metrics: ['在线', '周界 220m', '越界 0', '报警 0'],
    rows: [['围栏类型', '电子'], ['风险等级', '中'], ['关联摄像头', 'CAMERA-SOUTH-01'], ['状态', '正常']],
  },
  'confined-space': {
    title: '受限空间作业',
    modelHint: '人孔 / 通风 / 气体检测 / 作业票',
    metrics: ['O2 20.9%', 'H2S 0ppm', 'CO 0ppm', 'LEL 0%'],
    rows: [['作业票', 'OPEN'], ['作业人数', '2'], ['监护人', '张工'], ['有效期', '4h']],
  },
};

export function inferDeviceSystems(meta = {}, index = 0) {
  const text = `${meta.deviceId || ''} ${meta.type || ''}`.toUpperCase();
  const systems = new Set();
  if (/CHILLER|COMPRESSOR|FORMATION|TEST|DEV-/.test(text)) systems.add('ELECTRICAL');
  if (/CHILLER|THERMAL|PUMP|HEAT/.test(text) || index % 11 === 0) systems.add('THERMAL');
  if (/COMPRESSOR|CHILLER|FORMATION|ASSEMBLY|TEST|DEV-/.test(text)) systems.add('ENERGY');
  if (/SAFETY|FENCE|CONFINED|GAS/.test(text)) systems.add('SAFETY');
  return [...systems];
}

export function buildPlaceholderNetwork(systemCode, bbox) {
  if (!bbox) return [];
  const size = { x: bbox.max.x - bbox.min.x, z: bbox.max.z - bbox.min.z };
  const center = { x: (bbox.max.x + bbox.min.x) / 2, z: (bbox.max.z + bbox.min.z) / 2 };
  const spanX = Math.max(size.x, 80);
  const spanZ = Math.max(size.z, 80);
  const y = systemCode === 'THERMAL' ? 1.2 : 1.8;
  return [
    [[center.x - spanX * 0.45, y, center.z - spanZ * 0.38], [center.x + spanX * 0.42, y, center.z - spanZ * 0.38]],
    [[center.x - spanX * 0.20, y, center.z - spanZ * 0.38], [center.x - spanX * 0.20, y, center.z + spanZ * 0.35]],
    [[center.x + spanX * 0.18, y, center.z - spanZ * 0.38], [center.x + spanX * 0.18, y, center.z + spanZ * 0.30]],
  ];
}
