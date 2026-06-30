// ==========================================================================
// MOCK API (slim) —— 计算型 demo 聚合 + 摄像头 PTZ
// --------------------------------------------------------------------------
// 历史：本文件曾承载 ~40 个 O&M 子系统的内存 CRUD。这些已全部 DB 化——
// 关系型核心域(备件/巡检任务·轨迹·报告/...)落各自表；长尾 O&M 实体落
// app_entities(JSONB) 并由 server.js 的 registerJsonCrud/registerJsonAssetSub
// 工厂提供真实 CRUD (契约与原 mock 一致，前端卡片零改动)。
// 本文件现仅保留：① 计算型 demo 聚合(weather/personnel-summary/compliance-summary/
// bigscreen/*)；② 摄像头 PTZ 指令占位。这些非实体 CRUD，待真实数据源/NVR·SDK 接入后
// 由各自真实端点替代。
// 挂载条件：仅非生产 或 ENABLE_MOCK_API=1 (见 server.js registerMockApi 调用处)。
// ==========================================================================

function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }

// 实体数据已迁 DB(app_entities + 各关系表)；保留空壳以兼容 server.js 启动调用。
function initMockData() {}

function registerMockApi(app, helpers) {
    const { wrap, badRequest, validateString, SAFE_ID_RE } = helpers;
    const now = () => new Date().toISOString();

    // 摄像头 PTZ 指令 (demo；真实流请接 NVR/萤石/SDK)
    app.post('/api/cameras/:id/ptz', wrap(async (req, res) => {
        const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
        if (err) return badRequest(res, err);
        res.json({ ok: true, cameraId: req.params.id, ptz: req.body || {}, message: 'Mock PTZ command accepted' });
    }));

    // 计算型 demo 聚合 (随机/抽样；真实接入后由各自端点替代)
    app.get('/api/weather', wrap(async (req, res) => res.json({
        location: req.query.siteCode || 'SITE-EAST-01',
        temperature: 22 + (Math.random() * 8 - 4),
        humidity: 45 + randInt(0, 30),
        windSpeed: randInt(1, 12),
        condition: ['sunny', 'cloudy', 'light-rain', 'overcast'][randInt(0, 3)],
        updatedAt: now(),
    })));

    app.get('/api/personnel-summary', wrap(async (req, res) => res.json({
        siteCode: req.query.siteCode || null,
        total: 320 + randInt(-20, 20),
        inspection: 45 + randInt(-5, 5),
        maintenance: 62 + randInt(-5, 5),
        control: 38 + randInt(-3, 3),
        office: 120 + randInt(-10, 10),
        contractors: 55 + randInt(-5, 5),
        zones: [
            { name: '生产区 A', count: 80 + randInt(-5, 5) },
            { name: '生产区 B', count: 60 + randInt(-5, 5) },
            { name: '能源站', count: 35 + randInt(-3, 3) },
            { name: '办公楼', count: 120 + randInt(-10, 10) },
        ],
        updatedAt: now(),
    })));

    app.get('/api/compliance-summary', wrap(async (req, res) => res.json({
        siteCode: req.query.siteCode || null,
        period: req.query.period || '2026-06',
        overall: 88 + randInt(-3, 5),
        exceeded: 2 + randInt(0, 3),
        warning: 5 + randInt(0, 4),
        normal: 110 + randInt(-5, 5),
        items: [
            { name: '电耗强度', value: 0.42, unit: 'kWh/m³', status: 'normal' },
            { name: '碳排强度', value: 0.38, unit: 'tCO2/万', status: 'warning' },
            { name: '出水合规', value: 99.2, unit: '%', status: 'normal' },
            { name: '设备完好', value: 96.5, unit: '%', status: 'normal' },
        ],
        updatedAt: now(),
    })));

    app.get('/api/bigscreen/kpis', wrap(async (req, res) => res.json({
        siteCode: req.query.siteCode || null,
        items: [
            { id: 'bigscreen-kpi-1', value: `${(8.4 + Math.random()).toFixed(1)} MW`, sub: '实时总负荷', trend: '↑ 3%' },
            { id: 'bigscreen-kpi-2', value: `${(1240 + randInt(-50, 50)).toLocaleString()} kWh`, sub: '今日累计电耗', trend: '↓ 1.2%' },
        ],
        total: 2,
        updatedAt: now(),
    })));

    app.get('/api/bigscreen/alarm-ticker', wrap(async (req, res) => res.json({
        siteCode: req.query.siteCode || null,
        items: [
            { time: '09:12', level: '重要', message: '空压站 #2 排气温度偏高' },
            { time: '09:08', level: '一般', message: '办公楼 A 区照明回路离线' },
            { time: '08:55', level: '严重', message: '换热站循环泵频率异常' },
            { time: '08:41', level: '一般', message: '南门道闸未复位' },
            { time: '08:22', level: '重要', message: '污泥脱水机 #1 扭矩超限' },
        ],
        total: 5,
        updatedAt: now(),
    })));
}

// 公开(演示)GET 前缀：长尾实体路径仍列于此，使其 GET 在 demo 公开(契约一致)。
const MOCK_PUBLIC_PREFIXES = [
    '/spare-parts', '/alarm-rules', '/alarm-notifications', '/predictive-warnings',
    '/process-point-tags', '/trend-groups', '/operation-tickets', '/process-boards',
    '/carbon-emissions', '/energy-optimization', '/energy-benchmarks',
    '/gas-monitor-points', '/fire-facilities', '/emergency-plans', '/personnel-positions', '/evacuation-routes',
    '/pipe-segments', '/manholes', '/cctv-inspections',
    '/video-recordings', '/ai-behavior-events', '/camera-presets', '/cameras/',
    '/inspection-tasks', '/inspector-tracks', '/inspection-reports',
    '/preventive-maintenance', '/workorder-kpis', '/knowledge-articles',
    '/custom-dashboards', '/correlation-analyses', '/process-simulations', '/data-exports',
    '/system-dictionaries', '/role-permissions', '/bim-mappings', '/sso-providers',
    '/lab-records', '/instrument-calibrations', '/regulatory-reports',
    '/dosing-stations', '/chemical-inventory', '/chemical-consumption',
    '/weather', '/personnel-summary', '/compliance-summary', '/bigscreen/',
];

module.exports = { registerMockApi, initMockData, MOCK_PUBLIC_PREFIXES };
