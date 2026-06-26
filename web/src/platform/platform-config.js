// roles: 哪些角色可见该模块；null 表示所有角色可见
export const PLATFORM_MENU = [
  { id: 'cockpit', code: 'M01', name: '总览', group: '综合驾驶舱', status: 'skeleton', roles: null },
  { id: 'twin-3d', code: 'M02', name: '三维', group: '综合驾驶舱', status: 'native', roles: null },
  { id: 'bigscreen', code: 'M16', name: '数据大屏', group: '数据大屏', status: 'skeleton', roles: null },
  { id: 'process', code: 'M03', name: '工艺', group: '生产域', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'water-quality', code: 'M09', name: '水质', group: '生产域', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'dosing', code: 'M10', name: '药剂', group: '生产域', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'equipment', code: 'M04', name: '设备', group: '资产域', status: 'skeleton', roles: null },
  { id: 'workorder', code: 'M07', name: '工单', group: '资产域', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'network', code: 'M12', name: '管网', group: '资产域', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'alarms', code: 'M05', name: '报警', group: '运行安全', status: 'skeleton', roles: null },
  { id: 'video', code: 'M11', name: '视频', group: '运行安全', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'safety', code: 'M13', name: '安全', group: '运行安全', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'inspection', code: 'M06', name: '巡检', group: '运行安全', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'energy', code: 'M08', name: '能耗', group: '经营分析', status: 'skeleton', roles: null },
  { id: 'analytics', code: 'M14', name: '报表', group: '经营分析', status: 'skeleton', roles: ['ADMIN', 'SUPER_ADMIN'] },
  { id: 'admin', code: 'M15', name: '设置', group: '平台治理', status: 'skeleton', roles: ['ADMIN', 'SUPER_ADMIN'] },
  { id: 'simulator', code: 'DEV', name: '模拟器', group: '平台治理', status: 'skeleton', roles: ['SUPER_ADMIN'] },
  { id: 'card-debugger', code: 'DEV', name: '卡片调试器', group: '平台治理', status: 'skeleton', roles: ['SUPER_ADMIN'] },
  // 供应商编辑端 (Phase D)：默认不启用，需 SHANHAIJING_EDITOR_ENABLED + admin/studio 角色
  { id: 'vendor-editor', code: 'M17', name: '供应商编辑端', group: '平台治理', status: 'skeleton', roles: ['ADMIN', 'SUPER_ADMIN'] },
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

// 页面模式 (PAGE_REGISTRY.mode)：
//   native-3d      —— 本项目 Three.js 三维运行台 (twin-3d 专属，作为 fallback 保留)
//   layout         —— 现有 layout skeleton (admin / simulator / card-debugger / bigscreen 等)
//   vendor-runtime —— 供应商运行端 iframe 承载 (启用时中区显示 iframe，未启用回退 layout)
//   vendor-editor  —— 预留，本轮不启用编辑端嵌入 (Phase D)
// 供应商运行端优先承载的业务模块：启用时这些模块中区显示 vendor iframe。
export const VENDOR_RUNTIME_PAGE_IDS = new Set([
  'cockpit', 'process', 'water-quality', 'dosing', 'equipment', 'workorder',
  'network', 'alarms', 'video', 'safety', 'inspection', 'energy', 'analytics',
]);

function resolvePageMode(id) {
  if (id === 'twin-3d') return 'native-3d';
  if (id === 'vendor-editor') return 'vendor-editor';
  if (VENDOR_RUNTIME_PAGE_IDS.has(id)) return 'vendor-runtime';
  return 'layout';
}

export const PAGE_REGISTRY = Object.fromEntries(PLATFORM_MENU.map((item) => [
  item.id,
  {
    ...item,
    title: item.id === 'twin-3d' ? '三维园区运行台' : (item.id === 'bigscreen' ? '数据大屏' : `${item.name}工作台`),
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
  bigscreenScene: { name: '大屏三维场景', variants: ['std', 'wide'] },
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
  bigscreen: layout('bigscreen', [
    // 顶部：通栏横向三维预览，占满整宽
    card('bigscreen-scene', 'bigscreenScene', 0, 0, 24, 7, { title: '三维园区运行态' }),
    // 第二行：4 个核心 KPI（与信息列表互换后，卡片类型保持不变，内容跟随移动）
    card('bigscreen-kpi-1', 'kpi', 0, 7, 6, 3, { title: '综合运行指数' }),
    card('bigscreen-kpi-2', 'kpi', 6, 7, 6, 3, { title: '实时负荷' }),
    card('bigscreen-right-1', 'list', 12, 7, 6, 3, { title: '能耗分项' }),
    card('bigscreen-left-1', 'list', 18, 7, 6, 3, { title: '关键设备状态' }),
    // 第三行：4 个信息列表
    card('bigscreen-personnel', 'kpi', 0, 10, 6, 4, { title: '人员在岗' }),
    card('bigscreen-weather', 'kpi', 6, 10, 6, 4, { title: '天气水文' }),
    card('bigscreen-left-2', 'list', 12, 10, 6, 4, { title: '待办工单' }),
    card('bigscreen-right-2', 'list', 18, 10, 6, 4, { title: '报警 Top5' }),
    // 底部：全宽报警滚动条
    card('bigscreen-ticker', 'ticker', 0, 14, 24, 2, { title: '实时报警滚动条' }),
  ], { columns: 24, rowHeight: 48 }),
  process: layout('process', [
    card('process-boards', 'list', 0, 0, 5, 8, { title: '工艺看板' }),
    card('process-scene', 'scene', 5, 0, 14, 8, { title: '3D 工艺场景' }),
    card('process-tags', 'table', 0, 8, 5, 7, { title: '实时测点', cols: ['测点', '数值', '状态'] }),
    card('process-pid', 'moduleSummary', 5, 8, 7, 7, { title: 'P&ID 流程图', sub: '支持电力/热网/能源物理流向叠加' }),
    card('process-trend', 'line', 12, 8, 7, 7, { title: '关键趋势曲线', series: ['负荷', '压力', '温度'] }),
  ]),
  'water-quality': layout('water-quality', [
    card('wq-compare', 'table', 0, 0, 7, 7, { title: '进出水水质对比', cols: ['指标', '进水', '出水', '限值'] }),
    card('wq-trend', 'line', 7, 0, 12, 7, { title: '在线监测趋势', series: ['进水', '出水', '限值'] }),
    card('wq-lab', 'table', 0, 7, 10, 6, { title: '化验记录', cols: ['时间', '取样点', '项目', '结果'] }),
    card('wq-calibration', 'list', 10, 7, 9, 6, { title: '仪表校准' }),
  ]),
  dosing: layout('dosing', [
    card('dosing-stations', 'list', 0, 0, 6, 8, { title: '加药站监控' }),
    card('dosing-curve', 'line', 6, 0, 8, 8, { title: '智能投加曲线', series: ['PAC', 'PAM', '次氯酸钠'] }),
    card('dosing-inventory', 'table', 14, 0, 5, 8, { title: '药剂库存', cols: ['名称', '库存', '安全库存'] }),
    card('dosing-consumption', 'line', 0, 8, 12, 6, { title: '药剂消耗趋势' }),
    card('dosing-ledger', 'table', 12, 8, 7, 6, { title: '药剂台账', cols: ['名称', '入库', '出库', '库存'] }),
  ]),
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
  safety: layout('safety', [
    card('safety-scene', 'scene', 0, 0, 13, 10, { title: '安全态势与疏散路径' }),
    card('safety-fences', 'list', 13, 0, 6, 4, { title: '电子围栏' }),
    card('safety-permits', 'list', 13, 4, 6, 4, { title: '作业票' }),
    card('safety-gas', 'gauge', 0, 10, 5, 5, { title: '气体监测' }),
    card('safety-fire', 'list', 5, 10, 5, 5, { title: '消防设施' }),
    card('safety-plans', 'list', 10, 10, 5, 5, { title: '应急预案' }),
    card('safety-personnel', 'miniMap', 15, 10, 4, 5, { title: '人员定位' }),
  ]),
  inspection: layout('inspection', [
    card('inspection-routes', 'list', 0, 0, 5, 8, { title: '巡检路线' }),
    card('inspection-tasks', 'list', 0, 8, 5, 5, { title: '巡检任务' }),
    card('inspection-today', 'kpi', 0, 13, 5, 4, { title: '今日巡检', routeId: '' }),
    card('inspection-route', 'scene', 5, 0, 14, 9, { title: '巡检路线与资产定位' }),
    card('inspection-tracks', 'list', 5, 9, 7, 8, { title: '轨迹回放' }),
    card('inspection-reports', 'list', 12, 9, 7, 8, { title: '巡检报告' }),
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
  analytics: layout('analytics', [
    card('analytics-dashboards', 'list', 0, 0, 5, 7, { title: '自定义看板' }),
    card('analytics-correlation', 'line', 5, 0, 9, 7, { title: '相关性分析' }),
    card('analytics-simulation', 'moduleSummary', 14, 0, 5, 7, { title: '工艺模型仿真' }),
    card('report-trend', 'line', 0, 7, 12, 7, { title: '趋势分析', series: ['水质', '能耗', '药耗'] }),
    card('report-center', 'list', 12, 7, 7, 7, { title: '报表中心', items: ['生产运行日报', '能耗药耗日报', '监管报表'] }),
  ]),
  admin: layout('admin', [
    card('admin-users', 'list', 0, 0, 5, 7, { title: '用户与权限' }),
    card('admin-roles', 'table', 5, 0, 7, 7, { title: '角色权限矩阵', cols: ['角色', '模块', '读', '写'] }),
    card('admin-dictionaries', 'list', 12, 0, 7, 7, { title: '字典与编码' }),
    card('admin-scada', 'list', 0, 7, 5, 7, { title: 'SCADA 适配登记' }),
    card('admin-cameras', 'list', 5, 7, 7, 7, { title: '摄像头接入' }),
    card('admin-bim', 'list', 12, 7, 7, 7, { title: 'BIM 模型映射' }),
  ]),
  simulator: layout('simulator', [
    card('sim-device', 'list', 0, 0, 5, 13, { title: '设备与点位' }),
    card('sim-command', 'assetDetail', 5, 0, 8, 7, { title: '命令与点位调试' }),
    card('sim-stats', 'list', 13, 0, 6, 13, { title: '统计指标/报警事件' }),
  ]),
  'card-debugger': layout('card-debugger', [
    card('debug-presets', 'list', 0, 0, 5, 13, { title: '注册卡片', items: Object.keys(CARD_REGISTRY) }),
    card('debug-preview', 'moduleSummary', 5, 0, 14, 13, { title: '卡片预览', sub: '校验尺寸、变体、绑定和空态' }),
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
    'twin-3d': '当前成熟的轻量化三维园区鸟瞰、对象选中、专题图层与模型上传入口。',
    bigscreen: '21:9 数据大屏：三维场景、KPI、报警滚动条一体化展示。',
    process: '承载电力、热网、能源和工艺管线的物理世界流向。',
    'water-quality': '进出水、在线仪表、化验台账和达标率。',
    dosing: '药剂库存、投加曲线、污泥外运和药耗台账。',
    equipment: '设备台账、构件属性、运行数据、资料与二维码。',
    workorder: '报修、派工、维修、验收和归档闭环。',
    network: '电缆、热网、给排水、气体等语义管段资产。',
    alarms: '实时报警列表、定位、确认、处置和复盘。',
    video: '视频墙、摄像头分布、AI 事件和云台控制。',
    safety: '气体监测、人员疏散、应急 SOP 和演练。',
    inspection: '路线、点位、巡检项、异常上报和回放。',
    energy: 'EMS 汇总、负荷曲线、站房入口、碳排与节能建议。',
    analytics: '报表模板、趋势分析、数据导出和自定义看板。',
    admin: '用户权限、菜单品牌、数据源、网关和部署运行。',
    simulator: '现场数据未接入前的点位、命令、报警和统计模拟。',
    'card-debugger': '卡片变体、绑定、空态、极值和布局尺寸调试。',
    'vendor-editor': '山海鲸编辑端嵌入 (admin/studio)；默认关闭，需配置 EDITOR_URL/ORIGIN/ENABLED。',
  };
  return descriptions[id] || '平台模块工作区。';
}
