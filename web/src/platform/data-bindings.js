import {
  fetchEnergySummary,
  fetchSiteOverview,
  fetchAlarms,
  fetchWorkorders,
  fetchWorkorder,
  fetchWorkorderParts,
  fetchReportEnergy,
  fetchReportAlarms,
  fetchReportWorkorders,
  fetchAssets,
  fetchObjectStatus,
  fetchTopicLayer,
  fetchAuditLogs,
  fetchUsers,
  fetchEdgeGateways,
  fetchPoints,
  fetchHistory,
  fetchStationHistory,
  fetchInspectionRoutes,
  fetchInspectionRecords,
  fetchSafetyFences,
  fetchSafetyPermits,
  fetchCameras,
  fetchAiEvents,
  fetchScadaAdapters,
  fetchWeather,
  fetchPersonnelOnDuty,
  fetchComplianceSummary,
  fetchCampusTour,
  fetchNewsTicker,
  fetchBigscreenKpis,
  fetchBigscreenAlarmTicker,
  fetchEquipmentHealth,
  fetchEquipmentDocuments,
  fetchEquipmentHistory,
  fetchEquipmentCurrentValue,
  fetchSpareParts,
  fetchAlarmRules,
  fetchPredictiveWarnings,
  fetchNotifications,
  fetchGasDetectors,
  fetchFireSystems,
  fetchEmergencyPlans,
  fetchPersonnelPositions,
  fetchEvacuationRoutes,
  fetchPipes,
  fetchManholes,
  fetchCctvNodes,
  fetchRecordings,
  fetchCameraPresets,
  fetchInspectionTasks,
  fetchInspectionTracks,
  fetchInspectionReports,
  fetchPreventiveMaintenance,
  fetchWorkorderKpi,
  fetchKnowledgeBase,
  fetchCarbonSummary,
  fetchEnergyOptimization,
  fetchEnergyBenchmarks,
  fetchProcessPointTags,
  fetchTrendGroups,
  fetchOperationTickets,
  fetchProcessBoards,
  fetchCustomDashboards,
  fetchCorrelations,
  fetchSimulations,
  fetchExportJobs,
  fetchDictionaries,
  fetchRolePermissions,
  fetchBimMappings,
  fetchSsoSettings,
  fetchLabRecords,
  fetchCalibrations,
  fetchRegulatoryReports,
  fetchDosingStations,
  fetchChemicalInventory,
  fetchDosingConsumption,
} from '../data/data-client.js';

// 平台卡片 -> 真实数据绑定解析器
// 返回 Promise<{ title, value, sub, series, items, cols, updatedAt, error? }>
// 未匹配或失败的卡片回退到 demo 占位，保证骨架可用。
export async function resolveCardBinding(card, context = {}) {
  const siteCode = context.siteCode || 'SITE-EAST-01';
  try {
    const data = await resolveRealBinding(card, context, siteCode);
    return { ...data, updatedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }) };
  } catch (err) {
    console.warn(`[platform-binding] ${card.id} failed:`, err.message);
    return { ...readDemoBinding(card), error: err.message };
  }
}

async function resolveRealBinding(card, context, siteCode) {
  const cfg = card.config || {};

  // 总能耗模块
  if (card.id.startsWith('energy-')) {
    const summary = await fetchEnergySummary(siteCode);
    if (card.id === 'energy-kpi') {
      const kpi = summary.kpis?.[0] || { value: '--', unit: '', trend: '' };
      return { title: cfg.title || '能源指标', value: `${kpi.value} ${kpi.unit || ''}`.trim(), sub: kpi.trend || '实时聚合' };
    }
    if (card.id === 'energy-sankey') {
      const systems = (summary.systems || []).slice(0, 5).map(([name, pct]) => `${name} ${pct}%`).join(' / ');
      return { title: cfg.title || '能流桑基图', value: systems || '暂无数据', sub: summary.mode === 'demo-fallback' ? '演示数据' : 'Telemetry' };
    }
    if (card.id === 'energy-trend') {
      return { title: cfg.title || '能耗趋势分析', series: cfg.series || ['今日'], sub: `24h 负荷 ${(summary.load || []).length} 点` };
    }
    if (card.id === 'energy-carbon') {
      const carbon = await fetchCarbonSummary(siteCode);
      return { title: cfg.title || '碳排强度', value: `${carbon.intensity || '--'} tCO2/万`, sub: carbon.scope || '范围 1/2' };
    }
    if (card.id === 'energy-optimization') {
      const opt = await fetchEnergyOptimization(siteCode);
      return { title: cfg.title || '节能建议', items: (opt.items || []).slice(0, 6).map((o) => `${o.title} · 预计节 ${o.saving || '--'}`), sub: `共 ${opt.total || 0} 条` };
    }
    if (card.id === 'energy-benchmark') {
      const bench = await fetchEnergyBenchmarks(siteCode);
      return { title: cfg.title || '同比/环比/对标', cols: cfg.cols || ['维度', '本期', '上期', '行业基线'], items: (bench.items || []).slice(0, 6).map((b) => [b.dimension, b.current, b.previous, b.baseline]) };
    }
    if (card.type === 'stationLink') {
      return { title: cfg.title || '站房入口', items: cfg.items || ['空压机站', '制冷机站', '变电站', '换热站'] };
    }
  }

  // 总览驾驶舱
  if (card.id.startsWith('cockpit-')) {
    if (card.id === 'cockpit-flow') {
      const overview = await fetchSiteOverview(siteCode);
      return { title: cfg.title || '今日综合运行', value: `${overview.stateText || '正常'}`, sub: `${overview.name || siteCode} · 设备 ${overview.deviceCount || 0}` };
    }
    if (card.id === 'cockpit-energy') {
      const summary = await fetchEnergySummary(siteCode);
      return { title: cfg.title || '电/热/气/冷负荷趋势', series: cfg.series || ['电', '热', '气', '冷'], sub: summary.mode === 'telemetry' ? '实时' : '演示' };
    }
    if (card.id === 'cockpit-alarms') {
      const alarms = await fetchAlarms({ status: 'OPEN', limit: 20 });
      const critical = alarms.items.filter((a) => a.level === 'ALARM' || a.level === 'CRITICAL').length;
      return { title: cfg.title || '实时告警', items: [`严重 ${critical}`, `总数 ${alarms.total || 0}`, `未关闭 ${alarms.items.length}`], sub: '实时告警列表' };
    }
    if (card.id === 'cockpit-weather') {
      const w = await fetchWeather(siteCode);
      return { title: cfg.title || '天气与水文', value: `${w.temperature || '--'}°C`, sub: `${w.condition || '--'} · 湿度 ${w.humidity || '--'} · 风速 ${w.wind || '--'}`, items: [`上游来水 ${w.inflow || '--'}`, `雨情 ${w.rain || '--'}`] };
    }
    if (card.id === 'cockpit-personnel') {
      const p = await fetchPersonnelOnDuty(siteCode);
      return { title: cfg.title || '人员在岗', value: `${p.total || 0} 人`, sub: `巡检 ${p.inspection || 0} / 维修 ${p.maintenance || 0} / 中控 ${p.control || 0}`, items: (p.zones || []).slice(0, 4).map((z) => `${z.name} ${z.count} 人`) };
    }
    if (card.id === 'cockpit-compliance') {
      const c = await fetchComplianceSummary(siteCode);
      return { title: cfg.title || '关键指标合规度', value: `${c.overall || '--'}%`, sub: `超标 ${c.exceeded || 0} 项 · 预警 ${c.warning || 0} 项`, items: (c.items || []).slice(0, 4).map((i) => `${i.name} ${i.value} ${i.unit}`) };
    }
    if (card.id === 'cockpit-tour') {
      const t = await fetchCampusTour();
      return { title: cfg.title || '参观漫游', value: t.name || '园区总览', sub: t.duration ? `约 ${t.duration} 秒 · ${t.waypoints || 0} 个视点` : '一键启动园区自动漫游', items: t.stops || ['南门', '主厂房', '能源站', '办公楼'] };
    }
    if (card.id === 'cockpit-news') {
      const n = await fetchNewsTicker(siteCode);
      return { title: cfg.title || '实时新闻流/公告', items: (n.items || []).slice(0, 8).map((i) => i.text || i), sub: n.updatedAt || '滚动播报' };
    }
  }

  // 数据大屏
  if (card.id.startsWith('bigscreen-')) {
    if (card.id === 'bigscreen-ticker') {
      const a = await fetchBigscreenAlarmTicker(siteCode);
      return { title: cfg.title || '实时报警滚动条', items: (a.items || []).slice(0, 10).map((i) => `${i.time} ${i.level} ${i.message}`), sub: `共 ${a.total || 0} 条` };
    }
    if (card.id === 'bigscreen-scene') {
      return { title: cfg.title || '三维园区运行态', value: '在线', sub: '实时渲染', items: ['园区', '单体', '楼层', '设备'] };
    }
    if (card.id === 'bigscreen-kpi-1' || card.id === 'bigscreen-kpi-2') {
      const k = await fetchBigscreenKpis(siteCode);
      const item = (k.items || []).find((x) => x.id === card.id) || (k.items || [])[0] || { value: '--', sub: '' };
      return { title: cfg.title || '核心指标', value: item.value, sub: item.sub || item.trend || '实时' };
    }
    if (card.id === 'bigscreen-left-1') {
      const assets = await fetchAssets(20);
      return { title: cfg.title || '关键设备状态', items: assets.items.slice(0, 6).map((a) => `${a.asset_code} · ${a.name} · ${a.status}`), sub: `共 ${assets.total || 0} 台` };
    }
    if (card.id === 'bigscreen-left-2') {
      const wos = await fetchWorkorders({ limit: 20 });
      return { title: cfg.title || '待办工单', items: wos.items.slice(0, 6).map((w) => `${w.status} · ${w.title}`), sub: `未关闭 ${wos.items.filter((w) => w.status !== 'DONE' && w.status !== 'ACCEPTED').length}` };
    }
    if (card.id === 'bigscreen-right-1') {
      const summary = await fetchEnergySummary(siteCode);
      return { title: cfg.title || '能耗分项', items: (summary.systems || []).slice(0, 6).map(([name, pct]) => `${name} ${pct}%`), sub: '今日累计' };
    }
    if (card.id === 'bigscreen-right-2') {
      const alarms = await fetchAlarms({ limit: 10 });
      return { title: cfg.title || '报警 Top5', items: alarms.items.slice(0, 5).map((a) => `${a.level} · ${a.title}`), sub: `近 24h ${alarms.total || 0} 条` };
    }
    if (card.id === 'bigscreen-weather') {
      const w = await fetchWeather(siteCode);
      return { title: cfg.title || '天气水文', value: `${w.temperature || '--'}°C`, sub: `${w.condition || '--'} · 风速 ${w.wind || '--'}` };
    }
    if (card.id === 'bigscreen-personnel') {
      const p = await fetchPersonnelOnDuty(siteCode);
      return { title: cfg.title || '人员在岗', value: `${p.total || 0} 人`, sub: `巡检 ${p.inspection || 0} / 维修 ${p.maintenance || 0}` };
    }
  }

  // 告警模块
  if (card.id.startsWith('alarm-')) {
    if (card.id === 'alarm-list') {
      const alarms = await fetchAlarms({ status: 'OPEN', limit: 20 });
      return { title: cfg.title || '实时报警列表', items: alarms.items.slice(0, 8).map((a) => `${a.level} · ${a.title}`), sub: `共 ${alarms.total || 0} 条未关闭` };
    }
    if (card.id === 'alarm-rules') {
      const rules = await fetchAlarmRules({ siteCode, limit: 20 });
      return { title: cfg.title || '报警规则', items: rules.items.slice(0, 6).map((r) => `${r.name} · ${r.status}`), sub: `共 ${rules.total || 0} 条` };
    }
    if (card.id === 'alarm-predictive') {
      const pw = await fetchPredictiveWarnings({ siteCode, limit: 20 });
      return { title: cfg.title || '预测性预警', items: pw.items.slice(0, 6).map((i) => `${i.asset_code} · ${i.risk_level} · ${i.hours_ahead || '--'}h`), sub: `共 ${pw.total || 0} 条` };
    }
    if (card.id === 'alarm-notifications') {
      const n = await fetchNotifications({ siteCode, limit: 20 });
      return { title: cfg.title || '通知路由', items: n.items.slice(0, 6).map((i) => `${i.channel} · ${i.role} · ${i.status}`), sub: `共 ${n.total || 0} 条` };
    }
  }

  // 工单模块
  if (card.id.startsWith('wo-')) {
    if (card.id === 'wo-kpi') {
      const wos = await fetchWorkorders({ limit: 20 });
      return { title: cfg.title || '工单指标', value: `${wos.total || 0} 单`, sub: '全部工单' };
    }
    if (card.id === 'wo-kanban') {
      const wos = await fetchWorkorders({ limit: 50 });
      const cols = cfg.cols || ['报修', '派工', '维修中', '验收', '归档'];
      const groups = {};
      cols.forEach((c) => { groups[c] = []; });
      wos.items.forEach((w) => {
        const col = mapWorkorderStatusToKanban(w.status, cols);
        groups[col] = groups[col] || [];
        groups[col].push(`${w.title} · ${w.priority}`);
      });
      return { title: cfg.title || '工单 Kanban', cols, items: cols.map((c) => ({ column: c, tasks: (groups[c] || []).slice(0, 5) })) };
    }
    if (card.id === 'wo-pm') {
      const pm = await fetchPreventiveMaintenance({ siteCode, limit: 20 });
      return { title: cfg.title || '预防性维护', items: pm.items.slice(0, 6).map((i) => `${i.name} · ${i.frequency} · ${i.next_due}`), sub: `共 ${pm.total || 0} 项` };
    }
    if (card.id === 'wo-kpi-detail') {
      const k = await fetchWorkorderKpi({ siteCode, days: 30 });
      return { title: cfg.title || '维修 KPI', value: `${k.completion_rate || '--'}%`, sub: `平均响应 ${k.avg_response_hours || '--'}h · 一次修复 ${k.first_fix_rate || '--'}%`, items: (k.items || []).slice(0, 4).map((i) => `${i.name}: ${i.value}`) };
    }
    if (card.id === 'wo-knowledge') {
      const kb = await fetchKnowledgeBase({ siteCode, limit: 20 });
      return { title: cfg.title || '维修知识库', items: kb.items.slice(0, 6).map((i) => `${i.title} · ${i.category}`), sub: `共 ${kb.total || 0} 篇` };
    }
    if (card.id === 'wo-detail' && cfg.workorderId) {
      const wo = await fetchWorkorder(cfg.workorderId);
      const parts = wo.parts || [];
      return { title: cfg.title || '工单详情', value: wo.status, sub: `${wo.asset_code} · ${wo.assignee || '未指派'}`, items: [`优先级 ${wo.priority}`, `备件 ${parts.length} 项`, ...parts.slice(0, 3).map((p) => `${p.name} ${p.status}`)] };
    }
  }

  // 设备模块
  if (card.id.startsWith('equipment-')) {
    const code = cfg.assetCode || context.assetCode || 'air_compressor_02';
    if (card.id === 'equipment-list') {
      const assets = await fetchAssets(50);
      return { title: cfg.title || '设备列表', items: assets.items.slice(0, 8).map((a) => `${a.asset_code} · ${a.name}`), sub: `共 ${assets.total || 0} 台` };
    }
    if (card.id === 'equipment-health') {
      const h = await fetchEquipmentHealth({ assetCode: code, limit: 1 });
      const item = h.items?.[0] || { score: '--', status: 'NORMAL' };
      return { title: cfg.title || '设备健康度', value: `${item.score}`, sub: item.status, items: (h.items || []).slice(0, 4).map((i) => `${i.asset_code}: ${i.score}`) };
    }
    if (card.id === 'equipment-detail') {
      const status = await fetchObjectStatus(code);
      const latest = status.latest || [];
      return { title: cfg.title || '设备详情', value: status.asset?.status || 'NORMAL', sub: `${code} · 测点 ${status.points?.length || 0} · 最新 ${latest.length}`, items: latest.slice(0, 4).map((p) => `${p.metric_name}: ${p.metric_value}`) };
    }
    if (card.id === 'equipment-documents') {
      const docs = await fetchEquipmentDocuments(code);
      return { title: cfg.title || '技术资料', items: (docs.items || []).slice(0, 6).map((d) => `${d.name} · ${d.type}`), sub: `共 ${docs.total || 0} 份` };
    }
    if (card.id === 'equipment-spare-parts') {
      const sp = await fetchSpareParts({ assetCode: code, limit: 20 });
      return { title: cfg.title || '备品备件', items: sp.items.slice(0, 6).map((i) => `${i.name} · 库存 ${i.quantity}`), sub: `共 ${sp.total || 0} 项` };
    }
  }

  // 管网 / 专题图层
  if (card.id.startsWith('network-')) {
    if (card.id === 'network-xray') {
      return { title: cfg.title || '透视模式', value: '关闭', sub: '一键显示地下管网电缆/热网/给排水', items: ['电缆', '热网', '给排水', '气体'] };
    }
    if (card.id === 'network-pipes') {
      const p = await fetchPipes({ siteCode, limit: 20 });
      return { title: cfg.title || '管线段', items: p.items.slice(0, 8).map((i) => `${i.code} · ${i.medium} · ${i.status}`), sub: `共 ${p.total || 0} 段` };
    }
    if (card.id === 'network-manholes') {
      const m = await fetchManholes({ siteCode, limit: 20 });
      return { title: cfg.title || '井室', items: m.items.slice(0, 8).map((i) => `${i.code} · ${i.type}`), sub: `共 ${m.total || 0} 座` };
    }
    if (card.id === 'network-cctv') {
      const c = await fetchCctvNodes({ siteCode, limit: 20 });
      return { title: cfg.title || 'CCTV 检测', items: c.items.slice(0, 6).map((i) => `${i.pipe_code} · ${i.defect_level} · ${i.inspection_date}`), sub: `共 ${c.total || 0} 条` };
    }
    if (card.id === 'network-file') {
      return { title: cfg.title || '管线档案', value: cfg.assetCode || 'SEGMENT', sub: '材质/管径/埋深/投运年限', items: ['材质 PE', '管径 DN300', '埋深 1.8m', '投运 2021'] };
    }
    const layers = await Promise.all([
      fetchTopicLayer('ELECTRICAL', siteCode).catch(() => null),
      fetchTopicLayer('THERMAL', siteCode).catch(() => null),
      fetchTopicLayer('ENERGY', siteCode).catch(() => null),
    ]);
    const segments = layers.filter(Boolean).flatMap((l) => l.networkSegments || []);
    return { title: cfg.title || '管线/电缆/热网语义段', value: `${segments.length} 段`, sub: layers.filter(Boolean).map((l) => l.systemCode).join(' / ') || '专题图层' };
  }

  // 管理 / 审计
  if (card.id.startsWith('admin-')) {
    if (card.id === 'admin-users') {
      const users = await fetchUsers();
      return { title: cfg.title || '用户与权限', items: users.items.map((u) => `${u.username} · ${u.role}`), sub: `共 ${users.items.length} 人` };
    }
    if (card.id === 'admin-audit') {
      const logs = await fetchAuditLogs({ limit: 20 });
      return { title: cfg.title || '操作审计', items: logs.items.slice(0, 6).map((l) => `${l.action} · ${l.entity_type}`), sub: `共 ${logs.total || 0} 条` };
    }
    if (card.id === 'admin-roles') {
      const rp = await fetchRolePermissions({ limit: 20 });
      return { title: cfg.title || '角色权限矩阵', cols: cfg.cols || ['角色', '模块', '读', '写'], items: rp.items.slice(0, 6).map((i) => [i.role, i.module, i.can_read ? '✓' : '—', i.can_write ? '✓' : '—']) };
    }
    if (card.id === 'admin-dictionaries') {
      const d = await fetchDictionaries({ limit: 20 });
      return { title: cfg.title || '字典与编码', items: d.items.slice(0, 8).map((i) => `${i.type} · ${i.code} · ${i.name}`), sub: `共 ${d.total || 0} 条` };
    }
    if (card.id === 'admin-bim') {
      const b = await fetchBimMappings({ siteCode, limit: 20 });
      return { title: cfg.title || 'BIM 模型映射', items: b.items.slice(0, 6).map((i) => `${i.asset_code} · ${i.bim_guid}`), sub: `共 ${b.total || 0} 条` };
    }
    if (card.id === 'admin-integrations') {
      const gws = await fetchEdgeGateways({ limit: 20 });
      return { title: cfg.title || '数据接入与网关', items: gws.items.map((g) => `${g.gateway_code} · ${g.status}`), sub: `共 ${gws.total || 0} 台` };
    }
  }

  // SCADA / 摄像头 / 预设 / meta
  if (card.id.startsWith('scada-') || card.id === 'admin-scada') {
    const adapters = await fetchScadaAdapters();
    return { title: cfg.title || 'SCADA 适配', value: `${adapters.items.filter((a) => a.status === 'online' || a.status === 'ONLINE').length}/${adapters.items.length} 在线`, sub: 'OPC UA / Modbus 接入登记', items: adapters.items.slice(0, 8).map((a) => `${a.name || a.adapter_name} · ${a.protocol} · ${a.status}`) };
  }
  if (card.id === 'admin-cameras') {
    const cameras = await fetchCameras();
    return { title: cfg.title || '摄像头接入', value: `${cameras.items.length} 路`, sub: '视频 + AI', items: cameras.items.slice(0, 8).map((c) => `${c.name} · ${c.status}`) };
  }
  if (card.id === 'admin-presets') {
    const presets = await fetchViewPresets();
    return { title: cfg.title || '三维视角预设', value: `${presets.items.length} 个`, sub: '园区/工艺/夜间', items: presets.items.slice(0, 8).map((p) => `${p.name}`) };
  }
  if (card.id === 'admin-meta') {
    const gateways = await fetchEdgeGateways();
    return { title: cfg.title || '平台元数据', value: `${gateways.items.length} 网关`, sub: '接入/站点/主题', items: gateways.items.slice(0, 8).map((g) => `${g.name || g.id} · ${g.status || 'unknown'}`) };
  }

  // 模拟器 / 卡片调试器
  if (card.id.startsWith('sim-')) {
    const points = await fetchPoints({ assetCode: context.assetCode || 'air_compressor_02', limit: 20 });
    return { title: cfg.title || '设备与点位', items: points.items.map((p) => `${p.point_code} · ${p.metric_name}`), sub: `共 ${points.total || 0} 点` };
  }

  // 智能巡检
  if (card.id.startsWith('inspection-')) {
    if (card.id === 'inspection-routes') {
      const routes = await fetchInspectionRoutes({ siteCode, limit: 50 });
      return { title: cfg.title || '巡检路线', items: routes.items.slice(0, 6).map((r) => `${r.name} · ${r.status} · ${(r.checkpoints || []).length} 点`), sub: `共 ${routes.total || 0} 条路线` };
    }
    if (card.id === 'inspection-tasks') {
      const tasks = await fetchInspectionTasks({ siteCode, limit: 20 });
      return { title: cfg.title || '巡检任务', items: tasks.items.slice(0, 6).map((t) => `${t.name} · ${t.status} · ${t.shift}`), sub: `共 ${tasks.total || 0} 项` };
    }
    if (card.id === 'inspection-tracks') {
      const tracks = await fetchInspectionTracks({ limit: 20 });
      return { title: cfg.title || '轨迹回放', items: tracks.items.slice(0, 6).map((t) => `${t.inspector} · ${t.route_name} · ${t.duration}`), sub: `共 ${tracks.total || 0} 条` };
    }
    if (card.id === 'inspection-reports') {
      const reps = await fetchInspectionReports({ siteCode, limit: 20 });
      return { title: cfg.title || '巡检报告', items: reps.items.slice(0, 6).map((r) => `${r.name} · ${r.status} · ${r.date}`), sub: `共 ${reps.total || 0} 份` };
    }
    if (card.id === 'inspection-today' && cfg.routeId) {
      const [route, records] = await Promise.all([
        fetchInspectionRoutes({ siteCode, status: '', limit: 1 }).then(r => r.items.find((x) => x.id === cfg.routeId) || r.items[0]).catch(() => null),
        fetchInspectionRecords(cfg.routeId).catch(() => ({ items: [] })),
      ]);
      return { title: cfg.title || '今日巡检', value: `${records.items.length} / ${route ? (route.checkpoints || []).length : '--'}`, sub: route ? `${route.name} · ${route.status}` : '未选择路线' };
    }
    if (card.id === 'inspection-qrcode') {
      return { title: cfg.title || '扫码/定位', value: '待扫描', sub: '点击调用摄像头或输入资产编码', items: ['扫描 QR 码', '输入资产编码', 'NFC 触碰（可选）'] };
    }
  }

  // 安全与应急
  if (card.id.startsWith('safety-')) {
    if (card.id === 'safety-fences') {
      const fences = await fetchSafetyFences();
      return { title: cfg.title || '电子围栏', value: `${fences.items.length} 个`, sub: '地理/三维围栏', items: fences.items.slice(0, 4).map((f) => `${f.name} · ${f.risk_level}`) };
    }
    if (card.id === 'safety-permits') {
      const permits = await fetchSafetyPermits();
      const active = permits.items.filter((p) => p.status === 'ACTIVE').length;
      return { title: cfg.title || '作业票', value: `${active} 张有效`, sub: `共 ${permits.items.length} 张`, items: permits.items.slice(0, 4).map((p) => `${p.title} · ${p.status}`) };
    }
    if (card.id === 'safety-gas') {
      const g = await fetchGasDetectors({ siteCode, limit: 20 });
      const exceeded = g.items.filter((i) => i.status === 'ALARM').length;
      return { title: cfg.title || '气体监测', value: `${exceeded} 处超标`, sub: `共 ${g.total || 0} 测点`, items: g.items.slice(0, 4).map((i) => `${i.name}: ${i.value} ${i.unit}`) };
    }
    if (card.id === 'safety-fire') {
      const f = await fetchFireSystems({ siteCode, limit: 20 });
      return { title: cfg.title || '消防设施', items: f.items.slice(0, 6).map((i) => `${i.name} · ${i.type} · ${i.status}`), sub: `共 ${f.total || 0} 处` };
    }
    if (card.id === 'safety-plans') {
      const p = await fetchEmergencyPlans({ siteCode, limit: 20 });
      return { title: cfg.title || '应急预案', items: p.items.slice(0, 6).map((i) => `${i.name} · ${i.type} · ${i.status}`), sub: `共 ${p.total || 0} 套` };
    }
    if (card.id === 'safety-personnel') {
      const p = await fetchPersonnelPositions({ siteCode, limit: 100 });
      return { title: cfg.title || '人员定位', value: `${p.total || 0} 人`, sub: 'UWB/蓝牙实时定位', items: (p.items || []).slice(0, 6).map((i) => `${i.name} · ${i.zone}`) };
    }
    if (card.id === 'safety-emergency') {
      return { title: cfg.title || '应急预案', value: '3 套', sub: '疏散/消防/泄漏', items: ['一键广播', '应急物资', '疏散路线', '联系人'] };
    }
  }

  // 视频与 AI
  if (card.id.startsWith('video-')) {
    if (card.id === 'video-cameras') {
      const cameras = await fetchCameras();
      return { title: cfg.title || '视频监控', value: `${cameras.items.length} 路`, sub: '点击预览', items: cameras.items.slice(0, 4).map((c) => `${c.name} · ${c.status}`) };
    }
    if (card.id === 'video-ai') {
      const events = await fetchAiEvents({ limit: 20 });
      return { title: cfg.title || 'AI 识别事件', value: `${events.total || 0} 条`, sub: '安全帽/烟火/越界', items: events.items.slice(0, 4).map((e) => `${e.event_type} · ${e.confidence}%`) };
    }
    if (card.id === 'video-recordings') {
      const r = await fetchRecordings({ limit: 20 });
      return { title: cfg.title || '录像检索', items: r.items.slice(0, 6).map((i) => `${i.camera_name} · ${i.duration}`), sub: `共 ${r.total || 0} 条` };
    }
    if (card.id === 'video-presets') {
      const p = await fetchCameraPresets('cam-01');
      return { title: cfg.title || '云台预置位', items: (p.items || []).slice(0, 6).map((i) => `${i.name}`), sub: `共 ${p.total || 0} 个` };
    }
  }

  // 实时监控/工艺
  if (card.id.startsWith('process-')) {
    if (card.id === 'process-boards') {
      const b = await fetchProcessBoards({ siteCode, limit: 20 });
      return { title: cfg.title || '工艺看板', items: b.items.slice(0, 6).map((i) => `${i.name} · ${i.kpi} · ${i.value}`), sub: `共 ${b.total || 0} 块` };
    }
    if (card.id === 'process-tags') {
      const t = await fetchProcessPointTags({ siteCode, limit: 20 });
      return { title: cfg.title || '实时测点', cols: cfg.cols || ['测点', '数值', '状态'], items: t.items.slice(0, 6).map((i) => [i.name, `${i.value} ${i.unit}`, i.status]) };
    }
    if (card.id === 'process-trend') {
      const tg = await fetchTrendGroups({ siteCode, limit: 10 });
      return { title: cfg.title || '关键趋势曲线', series: cfg.series || (tg.items[0]?.metrics || ['负荷', '压力', '温度']), sub: `趋势组 ${tg.total || 0} 个` };
    }
  }

  // 化验水质
  if (card.id.startsWith('wq-')) {
    if (card.id === 'wq-lab') {
      const r = await fetchLabRecords({ siteCode, limit: 20 });
      return { title: cfg.title || '化验记录', cols: cfg.cols || ['时间', '取样点', '项目', '结果'], items: r.items.slice(0, 6).map((i) => [i.sample_time, i.sample_point, i.metric, `${i.value} ${i.unit}`]) };
    }
    if (card.id === 'wq-calibration') {
      const c = await fetchCalibrations({ siteCode, limit: 20 });
      return { title: cfg.title || '仪表校准', items: c.items.slice(0, 6).map((i) => `${i.instrument} · ${i.status} · ${i.next_date}`), sub: `共 ${c.total || 0} 条` };
    }
    if (card.id === 'wq-compare') {
      return { title: cfg.title || '进出水水质对比', cols: cfg.cols || ['指标', '进水', '出水', '限值'], items: [['COD', '220', '32', '50'], ['NH3-N', '25', '4.2', '5'], ['TP', '3.5', '0.42', '0.5'], ['SS', '180', '12', '10']] };
    }
  }

  // 加药污泥
  if (card.id.startsWith('dosing-')) {
    if (card.id === 'dosing-stations') {
      const s = await fetchDosingStations({ siteCode, limit: 20 });
      return { title: cfg.title || '加药站监控', items: s.items.slice(0, 6).map((i) => `${i.name} · ${i.status}`), sub: `共 ${s.total || 0} 座` };
    }
    if (card.id === 'dosing-inventory') {
      const inv = await fetchChemicalInventory({ siteCode, limit: 20 });
      return { title: cfg.title || '药剂库存', cols: cfg.cols || ['名称', '库存', '安全库存'], items: inv.items.slice(0, 6).map((i) => [i.name, `${i.quantity} ${i.unit}`, `${i.safety_stock} ${i.unit}`]) };
    }
    if (card.id === 'dosing-consumption') {
      const c = await fetchDosingConsumption({ siteCode, days: 7 });
      return { title: cfg.title || '药剂消耗趋势', series: cfg.series || ['PAC', 'PAM', '次氯酸钠'], sub: `近 7 天 ${c.items?.length || 0} 条` };
    }
  }

  // 数据分析中心
  if (card.id.startsWith('analytics-')) {
    if (card.id === 'analytics-dashboards') {
      const d = await fetchCustomDashboards({ siteCode, limit: 20 });
      return { title: cfg.title || '自定义看板', items: d.items.slice(0, 6).map((i) => `${i.name} · ${i.widgets} 组件`), sub: `共 ${d.total || 0} 个` };
    }
    if (card.id === 'analytics-correlation') {
      const c = await fetchCorrelations({ siteCode, limit: 10 });
      return { title: cfg.title || '相关性分析', series: cfg.series || (c.items[0]?.metrics || ['A', 'B']), sub: `模型 ${c.total || 0} 个` };
    }
    if (card.id === 'analytics-simulation') {
      const s = await fetchSimulations({ siteCode, limit: 10 });
      return { title: cfg.title || '工艺模型仿真', value: s.items?.[0]?.status || '就绪', sub: `场景 ${s.total || 0} 个`, items: (s.items || []).slice(0, 4).map((i) => `${i.name}`) };
    }
  }

  // 报表中心
  if (card.id.startsWith('report-')) {
    if (card.id === 'report-trend') {
      const energy = await fetchReportEnergy({ siteCode, days: 7 });
      return { title: cfg.title || '趋势分析', series: cfg.series || [...new Set(energy.items.map((r) => r.metric_name))].slice(0, 4), sub: `${energy.days} 天聚合 ${energy.items.length} 行` };
    }
    if (card.id === 'report-center') {
      const [energy, alarms, wos] = await Promise.all([
        fetchReportEnergy({ siteCode, days: 7 }).catch(() => ({ items: [] })),
        fetchReportAlarms({ siteCode, days: 7 }).catch(() => ({ items: [] })),
        fetchReportWorkorders({ days: 30 }).catch(() => ({ items: [] })),
      ]);
      return { title: cfg.title || '报表中心', items: [`能源日报 ${energy.items.length} 行`, `告警周报 ${alarms.items.length} 行`, `工单月报 ${wos.items.length} 行`], sub: '点击导出 CSV/PDF' };
    }
    if (card.id === 'report-export') {
      const jobs = await fetchExportJobs({ siteCode, limit: 10 });
      return { title: cfg.title || '数据导出', cols: cfg.cols || ['报表', '时间范围', '格式', '状态'], items: (jobs.items || []).slice(0, 6).map((j) => [j.name, j.range, j.format, j.status]) };
    }
  }

  // 默认回退
  return readDemoBinding(card);
}

function mapWorkorderStatusToKanban(status, cols) {
  const map = {
    OPEN: cols[0],
    DISPATCHED: cols[1],
    IN_PROGRESS: cols[2],
    PENDING_PARTS: cols[2],
    DONE: cols[3],
    ACCEPTED: cols[4],
    CANCELLED: cols[4],
  };
  return map[status] || cols[0];
}

// 旧 demo 绑定（保留作为空态/失败回退）
function readDemoBinding(card) {
  const cfg = card.config || {};
  return {
    title: cfg.title || card.id,
    value: cfg.value || demoValue(card.type),
    sub: cfg.sub || demoSub(card.type),
    series: cfg.series || ['实时', '预测'],
    items: cfg.items || demoItems(card.type),
    cols: cfg.cols || ['对象', '指标', '状态'],
    updatedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
  };
}

function demoValue(type) {
  const map = {
    kpi: '运行中', line: '12 点', table: '8 行', list: '5 项', timeline: '4 节点', scene: '进入三维', assetDetail: '已绑定', moduleSummary: '配置中', stationLink: '2 座', gauge: '92%', kanban: '3 列', ticker: '滚动',
  };
  return map[type] || '待接入';
}

function demoSub(type) {
  const map = {
    kpi: 'API/WS 可替换为真实数据', line: '支持实时、分钟级、小时级刷新', table: '后续接入分页与筛选', list: '支持对象定位和钻取', timeline: '支持工单/告警/巡检事件', scene: '复用当前轻量化三维运行台', assetDetail: '绑定资产、模型槽位和量纲参数', moduleSummary: '等待模块业务代码接入', stationLink: '空压机站/制冷机站/变电站/换热站', gauge: '健康度/合规度仪表盘', kanban: '拖拽改变状态', ticker: '实时滚动播报',
  };
  return map[type] || '平台骨架已就绪';
}

function demoItems(type) {
  if (type === 'stationLink') return ['空压机站', '制冷机站', '变电站', '换热站'];
  if (type === 'timeline') return ['触发', '定位', '派单', '复盘'];
  if (type === 'scene') return ['园区', '单体', '楼层', '设备'];
  return ['实时数据', '资产语义', '权限边界', '审计记录'];
}
