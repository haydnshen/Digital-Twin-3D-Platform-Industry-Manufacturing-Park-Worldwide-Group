// roles: 哪些角色可见该模块；null 表示所有角色可见
// icon: 导航图标（emoji），帮助快速辨识模块
export const PLATFORM_MENU = [
  { id: 'cockpit', code: 'M01', name: '总览', icon: '📊', group: '综合驾驶舱', status: 'skeleton', roles: null },
  { id: 'twin-3d', code: 'M02', name: '三维', icon: '🧭', group: '综合驾驶舱', status: 'native', roles: null },
  { id: 'equipment', code: 'M04', name: '设备', icon: '⚙️', group: '生产运营', status: 'skeleton', roles: null },
  { id: 'workorder', code: 'M07', name: '工单', icon: '📋', group: '生产运营', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'network', code: 'M12', name: '管网', icon: '🔗', group: '生产运营', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'alarms', code: 'M05', name: '报警', icon: '🔔', group: '运行安全', status: 'skeleton', roles: null },
  { id: 'video', code: 'M11', name: '视频', icon: '📹', group: '运行安全', status: 'skeleton', roles: ['ADMIN', 'OPERATOR', 'SUPER_ADMIN'] },
  { id: 'energy', code: 'M08', name: '能耗', icon: '⚡', group: '经营分析', status: 'skeleton', roles: null },
  { id: 'admin', code: 'M15', name: '设置', icon: '🔐', group: '平台治理', status: 'skeleton', roles: ['ADMIN', 'SUPER_ADMIN'] },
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

// ==========================================================================
// 每个模块的卡片布局 —— 遵循「主卡片 + 辅助卡片」的层次原则：
// 左上放大卡片（核心功能入口/主视图），右侧/下方放辅助卡片（明细）。
// 精简到 3~5 个核心卡片，避免信息过载。
// ==========================================================================
export const DEFAULT_LAYOUTS = {
  cockpit: layout('cockpit', [
    // 主入口：三维园区（大）
    card('cockpit-scene', 'scene', 0, 0, 13, 10, { title: '进入三维园区', sub: '浏览建筑、设备与实时数据，点击对象查看详情' }),
    // 右上：今日状态
    card('cockpit-flow', 'kpi', 13, 0, 6, 3, { title: '今日综合运行' }),
    card('cockpit-energy', 'line', 13, 3, 6, 7, { title: '电/热/气/冷负荷趋势', series: ['电', '热', '气', '冷'] }),
    // 下排：运营动态
    card('cockpit-alarms', 'list', 0, 10, 10, 6, { title: '实时告警' }),
    card('cockpit-work', 'timeline', 10, 10, 9, 6, { title: '待办工单与事件' }),
  ]),
  equipment: layout('equipment', [
    card('equipment-scene', 'scene', 0, 0, 12, 12, { title: '设备定位与高亮', sub: '在三维中定位设备，点击查看详情' }),
    card('equipment-list', 'list', 12, 0, 7, 7, { title: '设备列表' }),
    card('equipment-detail', 'assetDetail', 12, 7, 7, 5, { title: '设备详情' }),
  ]),
  workorder: layout('workorder', [
    card('wo-kanban', 'kanban', 0, 0, 13, 12, { title: '工单看板', sub: '待办 / 进行中 / 已完成' }),
    card('wo-kpi', 'kpi', 13, 0, 6, 6, { title: '工单指标' }),
    card('wo-pm', 'list', 13, 6, 6, 6, { title: '预防性维护' }),
  ]),
  network: layout('network', [
    card('network-scene', 'scene', 0, 0, 13, 12, { title: '管网三维视图', sub: '电缆、热网、给排水管段分布' }),
    card('network-pipes', 'list', 13, 0, 6, 6, { title: '管线段' }),
    card('network-manholes', 'list', 13, 6, 6, 6, { title: '井室' }),
  ]),
  alarms: layout('alarms', [
    card('alarm-list', 'list', 0, 0, 12, 12, { title: '实时报警列表', sub: '查看、确认、处置园区告警' }),
    card('alarm-rules', 'list', 12, 0, 7, 6, { title: '报警规则' }),
    card('alarm-notifications', 'list', 12, 6, 7, 6, { title: '通知路由' }),
  ]),
  video: layout('video', [
    card('video-wall', 'moduleSummary', 0, 0, 13, 12, { title: '视频墙', sub: '实时预览 + AI 事件' }),
    card('video-cameras', 'list', 13, 0, 6, 6, { title: '摄像头' }),
    card('video-ai', 'list', 13, 6, 6, 6, { title: 'AI 识别事件' }),
  ]),
  energy: layout('energy', [
    card('energy-trend', 'line', 0, 0, 13, 7, { title: '能耗趋势分析', series: ['今日', '上周同日'] }),
    card('energy-kpi', 'kpi', 13, 0, 6, 7, { title: '能源指标' }),
    card('energy-sankey', 'moduleSummary', 0, 7, 8, 8, { title: '能流桑基图', sub: '电/热/气/冷去向' }),
    card('energy-stations', 'stationLink', 8, 7, 11, 8, { title: '站房入口', items: ['空压机站', '制冷机站', '变电站', '换热站'] }),
  ]),
  admin: layout('admin', [
    card('admin-users', 'list', 0, 0, 9, 12, { title: '用户与权限', sub: '查看账号、角色与状态' }),
    card('admin-roles', 'table', 9, 0, 10, 7, { title: '角色权限矩阵', cols: ['角色', '模块', '读', '写'] }),
    card('admin-bim', 'list', 9, 7, 10, 5, { title: 'BIM 模型映射' }),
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
    cockpit: '园区运行总览：今日状态、告警与工单一屏掌握。',
    'twin-3d': '三维园区：浏览建筑、设备与实时数据，点击对象查看详情。',
    equipment: '设备台账：查找设备、查看状态与运行参数。',
    workorder: '工单管理：报修、派工、维修、验收全流程。',
    network: '管网资产：电缆、热网、给排水管段分布与档案。',
    alarms: '实时报警：查看、确认、处置园区告警。',
    video: '视频监控：查看园区摄像头与 AI 事件。',
    energy: '能耗分析：电/热/气/冷负荷与节能建议。',
    admin: '平台设置：用户、权限与系统配置。',
  };
  return descriptions[id] || '平台模块工作区。';
}
