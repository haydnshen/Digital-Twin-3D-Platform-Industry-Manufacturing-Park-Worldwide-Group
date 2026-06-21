const STATUS_UNITS = {
  voltage: 'V',
  current: 'A',
  power: 'kW',
  energyToday: 'kWh',
  energyYear: 'MWh',
  loadRate: '%',
  temperature: 'degC',
  pressure: 'MPa',
  flow: 'm3/h',
  vibration: 'mm/s',
  oee: '%',
  output: 'pcs/h',
  floorArea: 'm2',
  height: 'm',
  occupancy: '%',
};

const LEVEL_LABELS = {
  site: '基地',
  building: '单体',
  floor: '楼层',
  workshop: '车间',
  line: '产线',
  device: '设备',
  'topic-segment': '管线分段',
};

function fmt(value, unit = '') {
  if (value == null || value === '') return '--';
  if (typeof value === 'number') {
    const fixed = Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(2);
    return `${fixed}${unit ? ` ${unit}` : ''}`;
  }
  return `${value}${unit ? ` ${unit}` : ''}`;
}

function hashSeed(sel, site) {
  return String(sel?.deviceId || sel?.name || site?.siteCode || site?.site_code || 'site').split('').reduce((n, c) => n + c.charCodeAt(0), 0);
}

function healthScore(seed) {
  return 82 + (seed % 16);
}

function runningHours(seed) {
  return 1200 + (seed % 8000);
}

function documents(seed) {
  return ['手册', '图纸', '维保记录', '点检表'].slice(0, 1 + (seed % 4));
}

function baseMetrics(sel, site) {
  const seed = hashSeed(sel, site);
  const kind = sel?.kind || 'site';
  const loadBase = 48 + (seed % 38);
  const common = [
    ['运行状态', kind === 'topic-segment' ? '流向正常' : '运行中', ''],
    ['负荷率', loadBase, STATUS_UNITS.loadRate],
    ['今日电耗', 820 + seed * 3, STATUS_UNITS.energyToday],
    ['年累计电耗', 12.4 + (seed % 60) / 10, STATUS_UNITS.energyYear],
  ];
  if (kind === 'building') {
    return [...common, ['建筑面积', 8600 + seed * 12, STATUS_UNITS.floorArea], ['楼层数', 3 + (seed % 5), '层'], ['室内温度', 22 + (seed % 7), STATUS_UNITS.temperature], ['入住/投用率', 72 + (seed % 22), STATUS_UNITS.occupancy]];
  }
  if (kind === 'device') {
    return [...common, ['电压', 380, STATUS_UNITS.voltage], ['电流', 42 + (seed % 220), STATUS_UNITS.current], ['功率', 18 + (seed % 160), STATUS_UNITS.power], ['振动', 1.2 + (seed % 18) / 10, STATUS_UNITS.vibration], ['温度', 34 + (seed % 32), STATUS_UNITS.temperature]];
  }
  if (kind === 'topic-segment') {
    return [...common, ['入口压力', 0.42 + (seed % 40) / 100, STATUS_UNITS.pressure], ['流量', 120 + (seed % 360), STATUS_UNITS.flow], ['线损/温降', 1.5 + (seed % 20) / 10, '%'], ['资产语义', sel?.type || 'segment', '']];
  }
  return [...common, ['OEE', 78 + (seed % 15), STATUS_UNITS.oee], ['产出节拍', 120 + (seed % 180), STATUS_UNITS.output], ['环境温度', 23 + (seed % 8), STATUS_UNITS.temperature], ['综合能效', 0.78 + (seed % 15) / 100, '']];
}

function rowsHtml(rows, limit = rows.length) {
  return rows.slice(0, limit).map(([label, value, unit]) => `
    <div class="object-status-row">
      <span>${label}</span>
      <b>${fmt(value, unit)}</b>
      <i>${unit || '状态'}</i>
    </div>`).join('');
}

function apiRows(data) {
  const latestRows = Array.isArray(data?.latest) ? data.latest : [];
  const alarmRows = Array.isArray(data?.openAlarms) ? data.openAlarms : [];
  const rows = latestRows.slice(0, 10).map((r) => [
    r.metric_name || r.point_code || '测点',
    Number.isFinite(Number(r.metric_value)) ? Number(r.metric_value) : (r.raw_value ?? r.metric_value),
    r.unit || r.quality || '',
  ]);
  if (alarmRows.length) rows.unshift(['未关闭告警', alarmRows.length, '条']);
  return rows;
}

function telemetryRows(msg) {
  const rows = [];
  const metricName = msg?.metricName || msg?.metric_name || msg?.pointCode || msg?.point_code;
  const metricValue = msg?.metricValue ?? msg?.metric_value ?? msg?.value;
  if (metricName) rows.push([metricName, metricValue, msg?.unit || msg?.quality || 'WS']);
  const metrics = msg?.metrics && typeof msg.metrics === 'object' ? msg.metrics : null;
  if (metrics) {
    Object.entries(metrics).slice(0, 8).forEach(([name, value]) => rows.push([name, value, msg?.unit || 'WS']));
  }
  return rows;
}

function propertyCard(sel, site) {
  const seed = hashSeed(sel, site);
  const code = sel?.deviceId || sel?.name || site?.siteCode || site?.site_code || '--';
  const name = sel?.name || code;
  const type = sel?.type || sel?.kind || 'asset';
  const health = healthScore(seed);
  const hours = runningHours(seed);
  const docs = documents(seed);
  const healthClass = health >= 90 ? 'good' : health >= 75 ? 'warn' : 'bad';
  return `
    <div class="asset-property-card">
      <div class="asset-property-head">
        <b>${name}</b>
        <span class="asset-property-type">${type}</span>
      </div>
      <div class="asset-property-field"><span>资产编码</span><b>${code}</b></div>
      <div class="asset-property-field"><span>健康评分</span><b class="${healthClass}">${health}</b></div>
      <div class="asset-property-field"><span>累计运行</span><b>${hours} h</b></div>
      <div class="asset-property-field"><span>关联文档</span><b>${docs.join(' / ')}</b></div>
      <button class="asset-detail-link" data-asset-detail="${encodeURIComponent(code)}">查看资产详情 →</button>
    </div>`;
}

export function createObjectStatusPanel({ body, moreButton, getSite, fetchStatus } = {}) {
  const modal = document.getElementById('object-status-modal');
  const modalTitle = document.getElementById('object-status-title');
  const modalBody = document.getElementById('object-status-body');
  const closeBtn = document.getElementById('object-status-close');
  const assetDetailModal = document.getElementById('asset-detail-modal');
  const assetDetailClose = document.getElementById('asset-detail-close');
  const assetDetailBody = document.getElementById('asset-detail-body');
  const assetDetailTitle = document.getElementById('asset-detail-title');
  let current = null;
  let currentRows = [];
  let requestId = 0;

  function bindDetailLink() {
    body?.querySelector('[data-asset-detail]')?.addEventListener('click', () => openAssetDetail(current));
  }

  function openAssetDetail(sel) {
    if (!assetDetailModal || !assetDetailBody) return;
    const site = getSite?.();
    const seed = hashSeed(sel, site);
    const code = sel?.deviceId || sel?.name || '--';
    const name = sel?.name || code;
    const type = sel?.type || sel?.kind || 'asset';
    const health = healthScore(seed);
    const hours = runningHours(seed);
    const docs = documents(seed);
    if (assetDetailTitle) assetDetailTitle.textContent = `${name} · 资产详情`;
    assetDetailBody.innerHTML = `
      <dl class="asset-detail-dl">
        <dt>资产编码</dt><dd>${code}</dd>
        <dt>资产类型</dt><dd>${type}</dd>
        <dt>健康评分</dt><dd class="${health >= 90 ? 'good' : health >= 75 ? 'warn' : 'bad'}">${health}</dd>
        <dt>累计运行</dt><dd>${hours} h</dd>
        <dt>关联文档</dt><dd>${docs.map((d) => `<span class="asset-doc-tag">${d}</span>`).join('')}</dd>
        <dt>备注</dt><dd>生产环境可接入 EAM/CMMS 接口获取真实台账、维保记录与图纸。</dd>
      </dl>`;
    assetDetailModal.hidden = false;
  }

  function render(sel = null) {
    const site = getSite?.();
    current = sel || { kind: 'site', name: site?.name || '当前基地', deviceId: site?.siteCode || site?.site_code };
    currentRows = baseMetrics(current, site);
    if (!body) return;
    const level = LEVEL_LABELS[current.kind] || current.kind || '对象';
    body.innerHTML = `
      ${propertyCard(current, site)}
      <div class="object-status-head">
        <b>${current.name || current.deviceId || '当前对象'}</b>
        <span>${level} · ${current.deviceId || site?.siteCode || '--'}</span>
      </div>
      ${rowsHtml(currentRows, 6)}`;
    hydrateFromApi(current);
    bindDetailLink();
  }

  async function hydrateFromApi(sel) {
    if (!fetchStatus || !sel?.deviceId || sel.kind === 'site' || sel.kind === 'topic-segment') return;
    const token = ++requestId;
    try {
      const data = await fetchStatus(sel.deviceId);
      if (token !== requestId || current?.deviceId !== sel.deviceId) return;
      const rows = apiRows(data);
      if (!rows.length) return;
      currentRows = rows;
      const site = getSite?.();
      const level = LEVEL_LABELS[current.kind] || current.kind || '对象';
      body.innerHTML = `
        ${propertyCard(current, site)}
        <div class="object-status-head">
          <b>${current.name || current.deviceId || '当前对象'}</b>
          <span>${level} · ${current.deviceId || site?.siteCode || '--'}</span>
        </div>
        ${rowsHtml(currentRows, 6)}`;
      bindDetailLink();
    } catch {
      // Keep fallback rows visible when a picked demo object is not yet in DB.
    }
  }

  function applyTelemetry(deviceId, msg = {}) {
    const id = deviceId || msg.deviceId || msg.assetCode || msg.asset_code;
    if (!id || !current?.deviceId || String(id) !== String(current.deviceId)) return false;
    const incoming = telemetryRows(msg);
    if (!incoming.length) return false;
    const byLabel = new Map(currentRows.map((row) => [String(row[0]), row]));
    incoming.forEach((row) => byLabel.set(String(row[0]), row));
    currentRows = [...byLabel.values()].slice(0, 12);
    if (body) {
      const site = getSite?.();
      const level = LEVEL_LABELS[current.kind] || current.kind || '对象';
      body.innerHTML = `
        ${propertyCard(current, site)}
        <div class="object-status-head">
          <b>${current.name || current.deviceId || '当前对象'}</b>
          <span>${level} · ${current.deviceId || site?.siteCode || '--'} · WS</span>
        </div>
        ${rowsHtml(currentRows, 6)}`;
      bindDetailLink();
    }
    return true;
  }

  function openFull() {
    if (!modal || !modalTitle || !modalBody || !current) return;
    modalTitle.textContent = `${current.name || current.deviceId || '对象'} · 完整状态参数`;
    modalBody.innerHTML = `<div class="object-status-list full">${rowsHtml(currentRows)}</div>`;
    modal.hidden = false;
  }

  moreButton?.addEventListener('click', openFull);
  closeBtn?.addEventListener('click', () => { modal.hidden = true; });
  modal?.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
  assetDetailClose?.addEventListener('click', () => { assetDetailModal.hidden = true; });
  assetDetailModal?.addEventListener('click', (e) => { if (e.target === assetDetailModal) assetDetailModal.hidden = true; });

  render();
  return { setSelection: render, refreshSite: () => render(current?.kind === 'site' ? null : current), applyTelemetry, openAssetDetail };
}
