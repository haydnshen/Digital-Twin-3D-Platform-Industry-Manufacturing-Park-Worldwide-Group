// Level 5 选中驱动参数面板 (SPEC B1 L5 / B3)：
// 按用户反馈改为「右侧竖向列表」(不再用底部面板，避免遮挡中屏)。
// 未选中隐藏；数据分两类：静态元数据(lazy-fetch 一次) + 实时遥测(优先后端真实数据，回退 mock)。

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

const MOCK_FIELDS = ['电流', '电压', '频率', '功率', '转速', '流量', '温度', '压力', '振动', '含化学品'];

export function createLabelPanel() {
  const card = document.getElementById('detail-card');
  const head = document.getElementById('detail-head');
  const list = document.getElementById('detail-list');
  let current = null;
  let timer = null;
  const staticCache = new Map();
  const liveStore = new Map();
  const customStore = new Map();          // deviceId -> [[label, value], ...] 用户自定义参数 (SPEC B3 "+")

  // "+" 自定义添加参数：向当前对象追加一条参数 (写入 customStore)
  document.getElementById('add-param')?.addEventListener('click', () => {
    if (!current) return;
    const k = (prompt('参数名称') || '').trim();
    if (!k) return;
    const v = (prompt('参数值') || '').trim();
    const arr = customStore.get(current.deviceId) || [];
    arr.push([k, v]);
    customStore.set(current.deviceId, arr);
    paint();
  });

  function lazyFetchStatic(selection) {
    if (staticCache.has(selection.deviceId)) return staticCache.get(selection.deviceId);
    const data = STATIC_FIELDS.map(([k, fn]) => [k, fn(selection)]);
    staticCache.set(selection.deviceId, data);
    return data;
  }

  function mockRealtime() {
    const r = (min, max, u, d = 1) => `${(min + Math.random() * (max - min)).toFixed(d)} ${u}`;
    return [r(80, 420, 'A'), r(360, 410, 'V'), '50.0 Hz', r(15, 260, 'kW'),
      r(800, 3200, 'rpm', 0), r(12, 180, 'm³/h'), r(24, 68, '℃'), r(0.4, 1.2, 'MPa'),
      r(0.8, 4.5, 'mm/s', 2), Math.random() > 0.7 ? '是' : '否'];
  }

  function realtimeItems() {
    const live = current?.deviceId && liveStore.get(current.deviceId);
    if (live && live.metrics && Object.keys(live.metrics).length) {
      return Object.entries(live.metrics).map(([k, v]) => {
        const num = Number(v);
        return { k, v: Number.isFinite(num) ? num.toFixed(2) : String(v), live: true };
      });
    }
    const rt = mockRealtime();
    return MOCK_FIELDS.map((k, i) => ({ k, v: rt[i], live: false }));
  }

  function paint() {
    if (!current) return;
    const stat = lazyFetchStatic(current).map(([k, v]) => ({ k, v, live: false }));
    const rt = realtimeItems();
    const custom = (customStore.get(current.deviceId) || []).map(([k, v]) => ({ k, v, custom: true }));
    const src = rt.some((it) => it.live) ? '后端实时 ●' : 'mock';
    head.innerHTML = `参数 · ${current.name || current.deviceId} `
      + `<small class="muted" style="font-weight:400">(${src})</small>`;
    list.innerHTML = [...stat, ...rt, ...custom]
      .map((it) => `<div class="row"><span>${it.k}${it.custom ? ' ✎' : ''}</span><b class="${it.live ? 'live' : it.custom ? 'custom' : ''}">${it.v}</b></div>`).join('');
  }

  function show(selection) {
    current = selection;
    card.hidden = false;
    paint();
    if (timer) clearInterval(timer);
    timer = setInterval(paint, 800);
  }

  function hide() {
    current = null;
    card.hidden = true;
    if (timer) { clearInterval(timer); timer = null; }
  }

  function pushTelemetry(deviceId, payload) {
    if (!deviceId) return;
    liveStore.set(deviceId, { metrics: payload.metrics || payload || {}, ts: Date.now() });
    if (current && current.deviceId === deviceId) paint();
  }

  return { onSelect: (sel) => (sel ? show(sel) : hide()), pushTelemetry };
}
