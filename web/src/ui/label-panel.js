// Level 5 画布外标签面板 (SPEC B1 L5 / B3)：
// 未选中隐藏；选中时在大屏下方角落的收起/展开 HTML 面板显示，零 WebGL 开销。
// 数据分两类：静态元数据(选中时 lazy-fetch 一次) + 实时遥测(节流刷新，预留 MQTT/后端)。

const STATIC_FIELDS = [
  ['名称', (s) => s.name || '--'],
  ['类型', (s) => s.type || s.kind || '--'],
  ['厂家', () => '待客户提供'],
  ['型号', (s) => s.type || '--'],
  ['生产日期', () => '2026-01'],
  ['质保期', () => '5 年'],
  ['尺寸', () => '按CAD/BIM映射'],
  ['重量', () => '待录入'],
  ['装机功率', () => '— kW'],
  ['电压等级', () => '380V / 10kV'],
];

const REALTIME_FIELDS = ['电流', '电压', '频率', '功率', '转速', '流量', '温度', '压力', '振动', '含化学品'];

export function createLabelPanel() {
  const dock = document.getElementById('dock');
  const head = document.getElementById('dock-head');
  const grid = document.getElementById('dock-grid');
  let current = null;
  let timer = null;
  const staticCache = new Map(); // deviceId -> 静态元数据(模拟 lazy-fetch 一次)

  function lazyFetchStatic(selection) {
    if (staticCache.has(selection.deviceId)) return staticCache.get(selection.deviceId);
    // 模拟一次性异步拉取静态元数据 (将来换 GET /api/assets/:assetCode)
    const data = STATIC_FIELDS.map(([k, fn]) => [k, fn(selection)]);
    staticCache.set(selection.deviceId, data);
    return data;
  }

  function renderRealtime() {
    // 模拟实时遥测节流刷新 (将来换 后端实时通道/MQTT)
    const r = (min, max, u, d = 1) => `${(min + Math.random() * (max - min)).toFixed(d)} ${u}`;
    return [
      r(80, 420, 'A'), r(360, 410, 'V'), '50.0 Hz', r(15, 260, 'kW'),
      r(800, 3200, 'rpm', 0), r(12, 180, 'm³/h'), r(24, 68, '℃'), r(0.4, 1.2, 'MPa'),
      r(0.8, 4.5, 'mm/s', 2), Math.random() > 0.7 ? '是' : '否',
    ];
  }

  function paint() {
    if (!current) return;
    const stat = lazyFetchStatic(current);
    const rt = renderRealtime();
    const items = [
      ...stat.map(([k, v]) => ({ k, v, cls: '' })),
      ...REALTIME_FIELDS.map((k, i) => ({ k, v: rt[i], cls: 'rt' })),
    ];
    grid.innerHTML = items.map((it) => `<div class="item"><span>${it.k}</span><b>${it.v}</b></div>`).join('');
  }

  function show(selection) {
    current = selection;
    dock.hidden = false;
    dock.classList.remove('collapsed');
    head.innerHTML = `<span style="color:var(--cyan);font-size:10px;letter-spacing:.08em">${selection.kind === 'building' ? '厂房单体' : '设备'}</span>`
      + `<strong style="display:block;font-size:13px">${selection.name || selection.deviceId}</strong>`
      + `<small class="muted">ID: ${selection.deviceId || '--'}</small>`;
    paint();
    if (timer) clearInterval(timer);
    timer = setInterval(paint, 800); // 节流刷新
  }

  function hide() {
    current = null;
    dock.hidden = true;
    if (timer) { clearInterval(timer); timer = null; }
  }

  // onPick 入口：选中显示，未命中隐藏
  return { onSelect: (sel) => (sel ? show(sel) : hide()) };
}
