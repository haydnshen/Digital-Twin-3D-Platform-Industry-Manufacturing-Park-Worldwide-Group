// roles: 哪些角色可见该模块；null 表示所有角色可见
export const PLATFORM_MENU = [
  { id: 'cockpit', code: 'M01', name: '总览', group: '综合驾驶舱', status: 'skeleton', roles: null },
  { id: 'twin-3d', code: 'M02', name: '三维', group: '综合驾驶舱', status: 'native', roles: null },
  { id: 'equipment', code: 'M04', name: '设备', group: '生产运营', status: 'skeleton', roles: null },
  { id: 'workorder', code: 'M07', name: '工单', group: '生产运营', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'network', code: 'M12', name: '管网', group: '生产运营', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'alarms', code: 'M05', name: '报警', group: '运行安全', status: 'skeleton', roles: null },
  { id: 'video', code: 'M11', name: '视频', group: '运行安全', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'energy', code: 'M08', name: '能耗', group: '经营分析', status: 'skeleton', roles: null },
  { id: 'admin', code: 'M15', name: '设置', group: '平台治理', status: 'skeleton', roles: ['ADMIN', 'SUPER_ADMIN'] },
];

// 按角色的默认首页
export const ROLE_DEFAULT_PAGE = {
  SUPER_ADMIN: 'cockpit',
  ADMIN: 'cockpit',
  OPERATOR: 'alarms',
  VIEWER: 'cockpit',
};

// 按角色的信息密度（影响卡片默认是否折叠/简化）
export const ROLE_DENSITY = {
  SUPER_ADMIN: 'full',
  ADMIN: 'full',
  OPERATOR: 'operation',
  VIEWER: 'minimal',
};

// 页面模式：native-3d（本项目 Three.js 三维运行台）/ layout（卡片工作台骨架）
function resolvePageMode(id) {
  if (id === 'twin-3d') return 'native-3d';
  return 'layout';
}

export const PAGE_REGISTRY = Object.fromEntries(PLATFORM_MENU.map((item) => [
  item.id,
  {
    ...item,
    title: item.id === 'twin-3d' ? '三维园区运行台' : `${item.name}工作台`,
    mode: resolvePageMode(item.id),
    layoutId: item.id,
    description: pageDescription(item.id),
  },
]));

export const CARD_REGISTRY = {
  kpi: { name: '指标卡', variants: ['micro', 'std'] },
  line: { name: '趋势图', variants: ['std', 'wide'] },
  table: { name: '数据表', variants: ['std', 'wide'] },
  list: { name: '列表', variants: ['std', 'detail'] },
  timeline: { name: '时间线', variants: ['std', 'wide'] },
  scene: { name: '三维场景入口', variants: ['std', 'wide'] },
  assetDetail: { name: '资产详情', variants: ['std', 'detail'] },
  moduleSummary: { name: '模块摘要', variants: ['std'] },
  stationLink: { name: '站房入口', variants: ['std'] },
  kanban: { name: '看板', variants: ['std', 'wide'] },
  gauge: { name: '仪表盘', variants: ['std', 'micro'] },
  heatmap: { name: '热力图', variants: ['std'] },
  miniMap: { name: '小地图', variants: ['std'] },
  docList: { name: '文档列表', variants: ['std'] },
  ticker: { name: '滚动条', variants: ['std', 'wide'] },
};

const cockpitCards = [
  card('cockpit-flow', 'kpi', 0, 0, 5, 4, { title: '今日综合运行' }),
  card('cockpit-energy', 'line', 5, 0, 9, 4, { title: '电/热/气/冷负荷趋势', series: ['电', '热', '气', '冷'] }),
  card('cockpit-alarms', 'list', 14, 0, 5, 4, { title: '实时告警' }),
  card('cockpit-scene', 'scene', 0, 4, 12, 8, { title: '园区三维运行态', targetPage: 'twin-3d' }),
  card('cockpit-work', 'timeline', 12, 4, 7, 8, { title: '工单/巡检/安全事件' }),
  card('cockpit-weather', 'kpi', 0, 12, 5, 4, { title: '天气与水文' }),
  card('cockpit-personnel', 'kpi', 5, 12, 5, 4, { title: '人员在岗' }),
  card('cockpit-compliance', 'gauge', 10, 12, 5, 4, { title: '关键指标合规度' }),
  card('cockpit-tour', 'moduleSummary', 15, 12, 4, 4, { title: '参观漫游', sub: '一键启动园区自动漫游' }),
  card('cockpit-news', 'ticker', 0, 16, 19, 2, { title: '实时新闻流/公告' }),
];

export const DEFAULT_LAYOUTS = {
  cockpit: { id: 'cockpit', grid: { columns: 19, rowHeight: 32 }, cards: cockpitCards },
  equipment: layout('equipment', [
    card('equipment-scene', 'scene', 0, 0, 14, 7, { title: '设备定位与高亮' }),
    card('equipment-list', 'list', 14, 0, 5, 7, { title: '设备列表' }),
    card('equipment-detail', 'assetDetail', 0, 7, 7, 7, { title: '设备详情', assetCode: 'AUTO' }),
    card('equipment-health', 'gauge', 7, 7, 6, 7, { title: '设备健康度' }),
    card('equipment-documents', 'docList', 13, 7, 6, 4, { title: '技术资料' }),
    card('equipment-spare-parts', 'list', 13, 11, 6, 3, { title: '备品备件' }),
  ]),
  workorder: layout('workorder', [
    card('wo-kpi', 'kpi', 0, 0, 5, 3, { title: '工单指标' }),
    card('wo-kanban', 'kanban', 5, 0, 14, 6, { title: '工单 Kanban' }),
    card('wo-pm', 'list', 0, 3, 5, 6, { title: '预防性维护' }),
    card('wo-kpi-detail', 'gauge', 0, 9, 5, 6, { title: '维修 KPI' }),
    card('wo-detail', 'assetDetail', 19, 0, 5, 8, { title: '工单详情' }),
    card('wo-knowledge', 'list', 19, 8, 5, 7, { title: '维修知识库' }),
  ]),
  network: layout('network', [
    card('network-xray', 'moduleSummary', 0, 0, 5, 4, { title: '透视模式', sub: '一键显示地下管网' }),
    card('network-pipes', 'list', 0, 4, 5, 6, { title: '管线段' }),
    card('network-manholes', 'list', 0, 10, 5, 5, { title: '井室' }),
    card('network-scene', 'scene', 5, 0, 14, 8, { title: '管线/电缆/热网语义段' }),
    card('network-cctv', 'list', 5, 8, 7, 7, { title: 'CCTV 检测' }),
    card('network-file', 'assetDetail', 12, 8, 7, 7, { title: '管线档案', assetCode: 'SEGMENT' }),
  ]),
  alarms: layout('alarms', [
    card('alarm-scene', 'scene', 0, 0, 14, 7, { title: '报警定位与三维联动' }),
    card('alarm-list', 'list', 14, 0, 5, 7, { title: '实时报警列表' }),
    card('alarm-predictive', 'list', 0, 7, 7, 7, { title: '预测性预警' }),
    card('alarm-notifications', 'list', 7, 7, 6, 7, { title: '通知路由' }),
    card('alarm-rules', 'list', 13, 7, 6, 7, { title: '报警规则' }),
  ]),
  video: layout('video', [
    card('video-cameras', 'list', 0, 0, 5, 7, { title: '视频监控' }),
    card('video-ai', 'list', 0, 7, 5, 7, { title: 'AI 识别事件' }),
    card('video-wall', 'moduleSummary', 5, 0, 14, 14, { title: '视频墙', sub: '实时预览 + AI 事件' }),
    card('video-recordings', 'list', 19, 0, 5, 7, { title: '录像检索' }),
    card('video-presets', 'list', 19, 7, 5, 7, { title: '云台预置位' }),
  ]),
  energy: layout('energy', [
    card('energy-kpi', 'kpi', 0, 0, 6, 3, { title: '能源指标' }),
    card('energy-sankey', 'moduleSummary', 6, 0, 7, 7, { title: '能流桑基图', sub: '电/热/气/冷去向' }),
    card('energy-trend', 'line', 13, 0, 6, 7, { title: '能耗趋势分析', series: ['今日', '上周同日'] }),
    card('energy-carbon', 'gauge', 0, 3, 6, 4, { title: '碳排强度' }),
    card('energy-optimization', 'list', 0, 7, 6, 6, { title: '节能建议' }),
    card('energy-benchmark', 'table', 6, 7, 7, 6, { title: '同比/环比/对标', cols: ['维度', '本期', '上期', '行业基线'] }),
    card('energy-stations', 'stationLink', 13, 7, 6, 6, { title: '站房入口', items: ['空压机站', '制冷机站', '变电站', '换热站'] }),
  ]),
  admin: layout('admin', [
    card('admin-users', 'list', 0, 0, 5, 7, { title: '用户与权限' }),
    card('admin-roles', 'table', 5, 0, 7, 7, { title: '角色权限矩阵', cols: ['角色', '模块', '读', '写'] }),
    card('admin-dictionaries', 'list', 12, 0, 7, 7, { title: '字典与编码' }),
    card('admin-scada', 'list', 0, 7, 5, 7, { title: 'SCADA 适配登记' }),
    card('admin-cameras', 'list', 5, 7, 7, 7, { title: '摄像头接入' }),
    card('admin-bim', 'list', 12, 7, 7, 7, { title: 'BIM 模型映射' }),
  ]),
};

function layout(id, cards, grid = {}) {
  return { id, grid: { columns: grid.columns || 19, rowHeight: grid.rowHeight || 32 }, cards };
}

function card(id, type, x, y, w, h, config = {}) {
  return { id, type, variant: config.variant || 'std', grid: { x, y, w, h }, config };
}

function pageDescription(id) {
  const descriptions = {
    cockpit: '多基地经营、运行、告警、能源与三维总览。',
    'twin-3d': '轻量化三维园区鸟瞰、对象选中、专题图层与模型上传入口。',
    equipment: '设备台账、构件属性、运行数据、资料与二维码。',
    workorder: '报修、派工、维修、验收和归档闭环。',
    network: '电缆、热网、给排水、气体等语义管段资产。',
    alarms: '实时报警列表、定位、确认、处置和复盘。',
    video: '视频墙、摄像头分布、AI 事件和云台控制。',
    energy: 'EMS 汇总、负荷曲线、站房入口、碳排与节能建议。',
    admin: '用户权限、菜单品牌、数据源、网关和部署运行。',
  };
  return descriptions[id] || '平台模块工作区。';
}
