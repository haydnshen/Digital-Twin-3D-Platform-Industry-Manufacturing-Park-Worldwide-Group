export function buildEnergyDashboard(layer, site, summary = null) {
  const siteName = site?.name || site?.site_code || site?.siteCode || '当前基地';
  if (summary?.kpis?.length) {
    return {
      siteName,
      layerTitle: layer?.title || '能源管理',
      mode: summary.mode || 'telemetry',
      kpis: summary.kpis,
      load: summary.load || [],
      compare: summary.compare || [],
      systems: summary.systems || [],
      channels: buildChannels(summary.load || []),
      report: buildReport(summary),
    };
  }
  const base = [
    { label: '今日综合能耗', value: '128.6', unit: 'MWh', trend: '+3.2%' },
    { label: '最大需量', value: '9.4', unit: 'MW', trend: '-0.8%' },
    { label: '单位产值能耗', value: '0.82', unit: 'kWh/件', trend: '-4.1%' },
    { label: '碳排放', value: '76.2', unit: 'tCO2', trend: '+1.7%' },
  ];
  const load = [54, 61, 58, 73, 88, 94, 86, 79, 68, 72, 84, 91];
  const compare = [
    ['苏州总部', 128.6, 'MWh'],
    ['深圳零部件', 164.2, 'MWh'],
    ['成都组装', 96.8, 'MWh'],
    ['曼谷海外', 72.4, 'MWh'],
    ['德国海外', 68.5, 'MWh'],
  ];
  const systems = [
    ['动力电', 42],
    ['工艺热', 18],
    ['空压', 16],
    ['制冷', 14],
    ['照明办公', 10],
  ];
  return { siteName, layerTitle: layer?.title || '能源管理', mode: 'frontend-demo', kpis: base, load, compare, systems, channels: buildChannels(load), report: buildReport({ kpis: base }) };
}

export function energyDashboardHtml(dashboard) {
  const maxCompare = Math.max(...dashboard.compare.map(([, v]) => v), 1);
  return `
    <div class="energy-dashboard">
      <div class="energy-head"><b>${dashboard.layerTitle}</b><span>${dashboard.siteName} · ${dashboard.mode || 'demo'}</span></div>
      <div class="energy-kpis" data-energy-pop="关键指标">
        ${dashboard.kpis.map((k) => `<div><span>${k.label}</span><b>${k.value}<i>${k.unit}</i></b><em>${k.trend}</em></div>`).join('')}
      </div>
      <div class="energy-channels">
        ${dashboard.channels.map((c) => `<div class="energy-channel ${c.key}" data-energy-pop="${c.name}累计折线"><strong>${c.name}</strong>${sparklineSvg(c.values)}<p><span>累计</span><b>${c.total} ${c.unit}</b></p></div>`).join('')}
      </div>
      <div class="energy-section energy-load-section" data-energy-pop="综合负荷曲线">
        <strong>综合负荷曲线</strong>
        ${sparklineSvg(dashboard.load)}
      </div>
      <div class="energy-section energy-compare-section" data-energy-pop="多基地能耗对比">
        <strong>多基地能耗对比</strong>
        ${dashboard.compare.map(([name, value, unit]) => `<p><span>${name}</span><i style="--w:${(value / maxCompare) * 100}%"></i><b>${value} ${unit}</b></p>`).join('')}
      </div>
      <div class="energy-section energy-mix-section" data-energy-pop="系统能耗占比">
        <strong>系统能耗占比</strong>
        <div class="energy-mix">${dashboard.systems.map(([name, pct]) => `<span style="--p:${pct}%"><b>${name}</b><i>${pct}%</i></span>`).join('')}</div>
      </div>
      <div class="energy-report" data-energy-pop="今日汇报">
        <strong>今日汇报</strong>
        <span>${dashboard.report}</span>
      </div>
      <div class="energy-station-links">
        <button type="button" data-station-code="AIR-STATION-01" data-station-kind="air-compressor-station" data-station-name="空压机站">空压机站</button>
        <button type="button" data-station-code="CHILLER-01" data-station-kind="chiller-station" data-station-name="制冷机站">制冷机站</button>
      </div>
    </div>`;
}

function buildChannels(load) {
  const base = load.length ? load : [54, 61, 58, 73, 88, 94, 86, 79, 68, 72, 84, 91];
  const defs = [
    ['electric', '电', 'kWh', 1],
    ['heat', '热', 'GJ', 0.22],
    ['gas', '气', 'Nm3', 0.16],
    ['cold', '冷', 'RTh', 0.19],
  ];
  return defs.map(([key, name, unit, ratio], offset) => {
    const values = base.map((v, i) => Math.max(1, Number(v || 0) * ratio + Math.sin((i + offset) / 2) * 4));
    const total = values.reduce((a, b) => a + b, 0).toFixed(unit === 'GJ' ? 1 : 0);
    return { key, name, unit, values, total };
  });
}

function buildReport(summary) {
  const kpis = summary?.kpis || [];
  const energy = kpis[0] ? `${kpis[0].value}${kpis[0].unit || ''}` : '--';
  const peak = kpis[1] ? `${kpis[1].value}${kpis[1].unit || ''}` : '--';
  return `今日综合能耗 ${energy}，最大需量 ${peak}；电、热、气、冷分项曲线按几分钟刷新节奏更新，异常峰值可继续挂接告警与工单。`;
}

function sparklineSvg(values) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((v, i) => {
    const x = (i / Math.max(1, values.length - 1)) * 240;
    const y = 64 - ((v - min) / span) * 52 - 6;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return `<svg class="energy-load" viewBox="0 0 240 72" preserveAspectRatio="none"><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="2.4"/><polyline points="${points} 240,72 0,72" fill="currentColor" opacity=".08"/></svg>`;
}
