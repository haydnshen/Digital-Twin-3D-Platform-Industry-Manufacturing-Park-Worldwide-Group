// Level 5 选中驱动参数面板 (SPEC B1 L5 / B3) —— 数据可视化升级版。
// 右侧竖向：KPI 卡(大数值+单位+迷你趋势线 sparkline) + 环形仪表盘 gauge + 静态元数据 + "+"自定义。
// 实时优先后端真实数据(pushTelemetry)，无则 mock 跳动；每指标保留近 30 点历史画 sparkline。

const STATIC_FIELDS = [
  ['厂家', () => '待客户提供'], ['型号', (s) => s.type || '--'],
  ['生产日期', () => '2026-01'], ['质保期', () => '5 年'],
  ['尺寸', () => '按CAD/BIM'], ['装机功率', () => '— kW'], ['电压等级', () => '380V/10kV'],
];

// 数值型实时指标(画图用)：label, 量程上限(gauge/状态用), 单位, 区间
const METRICS = [
  { label: '功率', unit: 'kW', min: 0, max: 300, warn: 240, gen: () => 15 + Math.random() * 260 },
  { label: '温度', unit: '℃', min: 0, max: 120, warn: 90, gen: () => 24 + Math.random() * 50 },
  { label: '电流', unit: 'A', min: 0, max: 500, warn: 420, gen: () => 80 + Math.random() * 360 },
  { label: '流量', unit: 'm³/h', min: 0, max: 200, warn: 180, gen: () => 12 + Math.random() * 180 },
  { label: '压力', unit: 'MPa', min: 0, max: 1.6, warn: 1.2, gen: () => 0.4 + Math.random() * 1 },
  { label: '转速', unit: 'rpm', min: 0, max: 3600, warn: 3200, gen: () => 800 + Math.random() * 2600 },
];
const LIVE_LABELS = { pressure: '压力', temp: '温度', temperature: '温度', current: '电流', power: '功率', vibration: '振动', speed: '转速', flow: '流量', voltage: '电压' };

function sparkline(values, w = 120, h = 22, color = '#63e3eb') {
  if (!values.length) return '';
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1 || 1)) * w},${h - ((v - min) / span) * (h - 4) - 2}`).join(' ');
  const last = values[values.length - 1];
  const lx = w, ly = h - ((last - min) / span) * (h - 4) - 2;
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.4"/>
    <circle cx="${lx}" cy="${ly}" r="1.8" fill="${color}"/></svg>`;
}

function gauge(value, max, label, unit, danger) {
  const r = 26, cx = 32, cy = 32, c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, value / max));
  const col = danger ? '#f87171' : (frac > 0.8 ? '#f59e0b' : '#4ade80');
  return `<svg width="64" height="64" viewBox="0 0 64 64">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="6"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${col}" stroke-width="6" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac * 0.75)}" transform="rotate(135 ${cx} ${cy})"/>
    <text x="${cx}" y="${cy - 1}" text-anchor="middle" fill="#edf7f7" font-size="13" font-family="monospace">${value.toFixed(0)}</text>
    <text x="${cx}" y="${cy + 11}" text-anchor="middle" fill="#8ea8aa" font-size="7">${unit}</text></svg>`;
}

export function createLabelPanel() {
  const card = document.getElementById('detail-card');
  const head = document.getElementById('detail-head');
  const list = document.getElementById('detail-list');
  let current = null, timer = null;
  const staticCache = new Map(), liveStore = new Map(), customStore = new Map();
  const history = new Map(); // `${deviceId}::${label}` -> number[]

  document.getElementById('add-param')?.addEventListener('click', () => {
    if (!current) return;
    const k = (prompt('参数名称') || '').trim(); if (!k) return;
    const v = (prompt('参数值') || '').trim();
    const arr = customStore.get(current.deviceId) || []; arr.push([k, v]); customStore.set(current.deviceId, arr); paint();
  });

  function metricsNow() {
    const live = current?.deviceId && liveStore.get(current.deviceId);
    if (live?.metrics && Object.keys(live.metrics).length) {
      return Object.entries(live.metrics).map(([k, v]) => {
        const def = METRICS.find((m) => m.label === LIVE_LABELS[k]) || {};
        return { label: LIVE_LABELS[k] || k, value: Number(v) || 0, unit: def.unit || '', max: def.max || 100, warn: def.warn, live: true };
      });
    }
    return METRICS.map((m) => ({ label: m.label, value: m.gen(), unit: m.unit, max: m.max, warn: m.warn, live: false }));
  }

  function pushHist(label, v) {
    const key = `${current.deviceId}::${label}`;
    const arr = history.get(key) || []; arr.push(v); if (arr.length > 30) arr.shift(); history.set(key, arr); return arr;
  }

  function paint() {
    if (!current) return;
    const m = metricsNow();
    const src = m.some((x) => x.live) ? '后端实时 ●' : 'mock';
    head.innerHTML = `<span class="dh-name">${current.name || current.deviceId}</span><span class="dh-src">${src}</span>`;

    // 仪表盘 (主指标=第一个)
    const g = m[0];
    const gaugeHtml = g ? `<div class="gauge-wrap">${gauge(g.value, g.max, g.label, g.unit, g.warn && g.value > g.warn)}<small>${g.label}</small></div>` : '';

    // KPI 卡 + sparkline (前 4 个指标)
    const kpis = m.slice(0, 4).map((x) => {
      const hist = pushHist(x.label, x.value);
      const danger = x.warn && x.value > x.warn;
      const col = danger ? '#f87171' : (x.label === '功率' ? '#a78bfa' : '#4ade80');
      return `<div class="kpi ${danger ? 'danger' : ''}">
        <span class="kpi-l">${x.label}</span>
        <b class="kpi-v">${x.value.toFixed(x.value < 10 ? 2 : 0)}<i>${x.unit}</i></b>
        ${sparkline(hist, 116, 20, col)}</div>`;
    }).join('');

    const stat = (staticCache.get(current.deviceId) || []).map(([k, v]) => `<div class="row"><span>${k}</span><b>${v}</b></div>`).join('');
    const custom = (customStore.get(current.deviceId) || []).map(([k, v]) => `<div class="row"><span>${k} ✎</span><b class="custom">${v}</b></div>`).join('');

    list.innerHTML = `<div class="gauge-row">${gaugeHtml}</div>`
      + `<div class="kpi-grid">${kpis}</div>`
      + `<div class="sub-title">设备档案</div>${stat}${custom}`;
  }

  function show(sel) {
    current = sel;
    if (!staticCache.has(sel.deviceId)) staticCache.set(sel.deviceId, [['名称', sel.name || sel.deviceId], ['类型', sel.type || sel.kind], ...STATIC_FIELDS.map(([k, fn]) => [k, fn(sel)])]);
    card.hidden = false; paint();
    if (timer) clearInterval(timer); timer = setInterval(paint, 1000);
  }
  function hide() { current = null; card.hidden = true; if (timer) { clearInterval(timer); timer = null; } }
  function pushTelemetry(id, payload) { if (!id) return; liveStore.set(id, { metrics: payload.metrics || payload || {}, ts: Date.now() }); if (current?.deviceId === id) paint(); }

  return { onSelect: (s) => (s ? show(s) : hide()), pushTelemetry };
}
