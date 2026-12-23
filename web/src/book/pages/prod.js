// 生产总览、车间、产线、设备
import { LIMITS, METRICS, deviceMetricAt, formatSiteTime, getSite, lineKWAt, series, workshopMWAt } from '../../model/plant-model.mjs';
import { hrefOf, leafPage, neighbors, pageOfLine, pageOfWorkshop } from '../../model/page-manifest.mjs';
import { STATUS_TEXT, esc, icon, num, shape, shapeInner, tag } from '../dom.js';
import { chart, dataTable, lineChart, sparkline } from '../charts.js';
import { C, card, cards, dot, head, more, panel, recent, statusBar, worstOf } from '../parts.js';

const avgOee = (list) => list.reduce((n, w) => n + w.oee, 0) / list.length;
const TYPE = { PRESS: '压力机类', MACHINE: '机械设备', ROBOT: '机器人', CONVEYOR: '输送设备', FURNACE: '加热设备', PANEL: '电气设备', STATION: '工位与仪表', PUMP: '泵类', FAN: '风机', HYDRAULIC: '液压设备', CHILLER: '制冷设备', REACTOR: '反应设备', COMPRESSOR: '压缩机' };
const devHref = (d) => hrefOf(leafPage(d));
const shortName = (name) => name.replace(/^\d#/, '');

export const prod = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const c = snap.counts; const ws = Object.values(snap.workshops);
    const dots = (l) => `<span class="dots" aria-hidden="true">${S.lines.find((x) => x.code === l.code).devices.map((d) => `<i class="s-${snap.devices[d.code].status}"></i>`).join('')}</span>`;
    return `${head('生产', `${S.short} 5 个车间、15 条产线、300 台重点设备此刻的状态；一个点代表一台设备。`)}
    ${cards([
      card({ label: '平均 OEE', value: num(avgOee(ws), 1), unit: '%' }),
      card({ label: '车间总负荷', value: num(ws.reduce((n, w) => n + w.kw, 0) / 1000, 1), unit: 'MW' }),
      card({ label: '运行', value: `${c.RUN}`, unit: '台', sub: `待机 ${c.IDLE} 台` }),
      card({ href: `#/${S.slug}/alarms`, label: '告警 / 预警', value: `${c.ALARM} / ${c.WARN}`, unit: '台' }),
    ], 'c4')}
    ${panel('设备状态分布', statusBar(c))}
    <div class="matrix">${ws.map((w) => `<section class="mrow">
      <a class="mhead" href="${hrefOf(pageOfWorkshop(w.code))}"><b>${esc(w.name)}</b>${dot(worstOf(w.counts))}<span><span class="v">${num(w.kw / 1000, 1)}</span> MW · OEE <span class="v">${num(w.oee, 1)}</span>%</span>${icon('right', 16)}</a>
      <div class="mcells">${w.lines.map((l) => `<a class="mcell" href="${hrefOf(pageOfLine(l.code))}" aria-label="${esc(l.name)}，${num(l.kw / 1000, 2)} MW，告警 ${l.counts.ALARM}，预警 ${l.counts.WARN}"><span class="mn">${esc(l.name)}${dot(worstOf(l.counts))}</span>${dots(l)}<span class="mv"><b class="v">${num(l.kw / 1000, 2)}</b> MW</span></a>`).join('')}</div></section>`).join('')}</div>`;
  },
};

export const workshop = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const W = snap.workshops[ctx.page.code];
    const def = S.workshops.find((w) => w.code === W.code);
    const r = recent(S, { fn: workshopMWAt(def), end: snap.t, hours: 12, stepMin: 15, live: W.kw / 1000, sync: true });
    const spec = { ...r, unit: 'MW', digits: 2, series: [{ name: W.name, color: C.prod, points: r.points }] };
    const lines = W.lines.map((l) => {
      const ld = def.lines.find((x) => x.code === l.code);
      const s = recent(S, { fn: lineKWAt(ld), end: snap.t, hours: 6, stepMin: 15, live: l.kw, sync: true });
      return `<a class="card lcard" href="${hrefOf(pageOfLine(l.code))}"><span class="ck">${esc(l.name)}<span class="go">${icon('right', 16)}</span></span>
        <span class="cval"><b class="v">${num(l.kw / 1000, 2)}</b><i>MW</i></span>
        <span class="cspark">${sparkline(s.points.map((p) => p.v), C.prod, 130, 34)}<small>近 6 小时</small></span>
        <span class="oee"><span>OEE <b class="v">${num(l.oee, 1)}%</b></span><span class="meter" aria-hidden="true"><i style="width:${l.oee}%"></i></span><small>可用率 ${num(l.availability, 1)}% · 性能率 ${num(l.performance, 1)}% · 良率 ${num(l.quality, 1)}%</small></span>
        <span class="counts">${['RUN', 'IDLE', 'WARN', 'ALARM'].map((k) => `<span>${shape(k)}${STATUS_TEXT[k]} <b class="v">${l.counts[k]}</b></span>`).join('')}</span></a>`;
    }).join('');
    return `${head(W.name, `${S.short}${W.name}：3 条产线各用多少电、效率如何、有没有异常设备。`)}
    ${cards([
      card({ label: '车间负荷', value: num(W.kw / 1000, 2), unit: 'MW' }),
      card({ label: '平均 OEE', value: num(W.oee, 1), unit: '%' }),
      card({ label: '告警 / 预警', value: `${W.counts.ALARM} / ${W.counts.WARN}`, unit: '台', sub: `运行 ${W.counts.RUN} · 待机 ${W.counts.IDLE}` }),
    ], 'c3')}
    <div class="cards c3 lines">${lines}</div>
    <p class="hint sumnote">3 条产线相加即车间负荷 ${num(W.kw / 1000, 2)} MW（各项四舍五入，末位可能差 0.01）。</p>
    ${panel('车间负荷 · 近 12 小时', `${chart('ws', 200, (w) => lineChart(spec, w, 200), `${W.name}近 12 小时负荷曲线，当前 ${num(W.kw / 1000, 2)} MW`)}${dataTable(spec, 4)}`)}`;
  },
};

// ── 产线平面图：10 个工序沿输送线排开，1# 与 2# 分列两侧 ──
export function plan(snap, lineCode, width, { highlight, compact } = {}) {
  const line = getSite(snap.siteCode).lines.find((l) => l.code === lineCode);
  const horizontal = width >= 880 || (compact && width >= 560);
  const cols = 10;
  const grid = compact && !horizontal;
  const tile = (d, x, y, w, h) => {
    const D = snap.devices[d.code];
    const n = String(d.no).padStart(2, '0');
    const me = d.code === highlight;
    let inner = `<rect class="tile s-${D.status}${me ? ' me' : ''}" x="${x}" y="${y}" width="${w}" height="${h}" rx="4"/>
      <svg class="sh s-${D.status}" x="${x + 6}" y="${y + 7}" width="10" height="10" viewBox="0 0 10 10" fill="currentColor">${shapeInner(D.status)}</svg>`;
    if (compact) inner += `<text class="tid" x="${x + w / 2}" y="${y + h - 7}" text-anchor="middle">${n}</text>`;
    else if (horizontal) inner += `<text class="tid" x="${x + w - 6}" y="${y + 16}" text-anchor="end">${n}</text><text class="tnm" x="${x + w / 2}" y="${y + 36}" text-anchor="middle"${shortName(d.name).length * 13 > w - 4 ? ` textLength="${w - 6}" lengthAdjust="spacingAndGlyphs"` : ''}>${esc(shortName(d.name))}</text><text class="tv" x="${x + w / 2}" y="${y + 55}" text-anchor="middle">${num(D.p, 0)} kW</text>`;
    else inner += `<text class="tid" x="${x + 21}" y="${y + 16}">${n}</text><text class="tv" x="${x + w - 6}" y="${y + 16}" text-anchor="end">${num(D.p, 0)} kW</text><text class="tnm" x="${x + 6}" y="${y + 36}">${esc(shortName(d.name))}</text>`;
    return `<a href="${devHref(d)}" aria-label="${esc(d.name)}，${STATUS_TEXT[D.status]}，${num(D.p, 1)} kW"${me ? ' aria-current="true"' : ''}>${inner}</a>`;
  };
  if (horizontal) {
    const gap = 6; const w = Math.floor((width - gap * (cols - 1)) / cols); const h = compact ? 44 : 64; const belt = compact ? 14 : 30;
    const H = h * 2 + belt + 12;
    let o = `<svg class="plan" width="${width}" height="${H + (compact ? 0 : 20)}">`;
    const by = h + 6;
    o += `<rect class="belt" x="0" y="${by}" width="${width}" height="${belt}" rx="3"/>`;
    for (let i = 0; i < cols; i += 1) { const cx = i * (w + gap) + w / 2; o += `<path class="chev" d="M${cx - 4} ${by + belt / 2 - 4}l4 4-4 4"/>`; }
    line.devices.forEach((d) => { const col = Math.floor((d.no - 1) / 2); o += tile(d, col * (w + gap), d.no % 2 ? 0 : by + belt + 6, w, h); });
    if (!compact) o += `<text class="ax" x="0" y="${H + 16}">上排 1# 机组 · 下排 2# 机组 · 箭头为物料流向</text>`;
    return `${o}</svg>`;
  }
  if (grid) {
    // 工序 1–5 一组、6–10 一组，每组上 1# 下 2#
    const gap = 4; const w = Math.floor((width - gap * 4) / 5); const h = 44; const belt = 12; const block = h * 2 + belt + gap * 2;
    let o = `<svg class="plan" width="${width}" height="${block * 2 + 12}">`;
    for (let g = 0; g < 2; g += 1) {
      const by = g * (block + 12) + h + gap;
      o += `<rect class="belt" x="0" y="${by}" width="${width}" height="${belt}" rx="3"/>`;
      for (let i = 0; i < 5; i += 1) { const cx = i * (w + gap) + w / 2; o += `<path class="chev" d="M${cx - 3} ${by + 3}l3 3-3 3"/>`; }
    }
    line.devices.forEach((d) => { const col = Math.floor((d.no - 1) / 2); o += tile(d, (col % 5) * (w + gap), Math.floor(col / 5) * (block + 12) + (d.no % 2 ? 0 : h + belt + gap * 2), w, h); });
    return `${o}</svg>`;
  }
  const belt = 24; const gap = 6; const w = Math.floor((width - belt - gap * 2) / 2); const h = 46;
  const H = 20 + cols * (h + gap);
  let o = `<svg class="plan" width="${width}" height="${H}"><text class="ax" x="${w / 2}" y="12" text-anchor="middle">1# 机组</text><text class="ax" x="${width - w / 2}" y="12" text-anchor="middle">2# 机组</text>
    <rect class="belt" x="${w + gap}" y="20" width="${belt}" height="${H - 26}" rx="3"/>`;
  for (let i = 0; i < cols; i += 1) { const cy = 20 + i * (h + gap) + h / 2; o += `<path class="chev" d="M${w + gap + belt / 2 - 4} ${cy - 2}l4 4 4-4"/>`; }
  line.devices.forEach((d) => { const row = Math.floor((d.no - 1) / 2); o += tile(d, d.no % 2 ? 0 : width - w, 20 + row * (h + gap), w, h); });
  return `${o}</svg>`;
}

export const linePage = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const L = snap.lines[ctx.page.code];
    const def = S.lines.find((l) => l.code === L.code);
    const rows = def.devices.map((d) => {
      const D = snap.devices[d.code];
      return `<tr data-key="${d.code}"><td class="c-no">${String(d.no).padStart(2, '0')}</td><th scope="row" class="c-name"><a href="${devHref(d)}">${esc(d.name)}</a></th><td class="c-st">${tag(D.status)}</td><td class="c-p"><b class="v">${num(D.p, 1)}</b><i> kW</i></td><td data-l="负载"><span class="v">${num(D.load, 1)}</span>%</td><td data-l="温度"><span class="v">${num(D.temp, 1)}</span>°C</td><td data-l="振动"><span class="v">${num(D.vib, 2)}</span></td><td data-l="电流"><span class="v">${num(D.cur, 1)}</span>A</td></tr>`;
    }).join('');
    return `${head(L.name, `${S.short}${L.workshopName}的一条产线：20 台重点设备，颜色和形状表示状态，点任一台看详情。`)}
    ${cards([
      card({ label: '产线负荷', value: num(L.kw / 1000, 2), unit: 'MW' }),
      card({ label: 'OEE', value: num(L.oee, 1), unit: '%', sub: `可用率 ${num(L.availability, 1)}%` }),
      card({ label: '告警 / 预警', value: `${L.counts.ALARM} / ${L.counts.WARN}`, unit: '台', sub: `运行 ${L.counts.RUN} · 待机 ${L.counts.IDLE}` }),
    ], 'c3 tight')}
    ${panel('产线平面图', chart('plan', window.innerWidth >= 900 ? 170 : 520, (w) => plan(snap, L.code, w), `${L.name}平面图`, '', 'group'), `<a class="more" href="#/${S.slug}/3d?focus=${L.code}">在三维中查看${icon('right', 16)}</a>`)}
    ${panel('逐台清单', `<div class="tw"><table class="dev"><thead><tr><th>编号</th><th>设备</th><th>状态</th><th>功率 kW</th><th>负载率</th><th>温度</th><th>振动 mm/s</th><th>电流</th></tr></thead><tbody>${rows}
      <tr class="sum"><td class="c-no"></td><th scope="row" class="c-name">20 台小计</th><td class="c-st"></td><td class="c-p"><b class="v">${num(L.keyKW, 1)}</b><i> kW</i></td><td colspan="4" class="c-rest"></td></tr>
      <tr class="sum"><td class="c-no"></td><th scope="row" class="c-name">其余设备汇总</th><td class="c-st"></td><td class="c-p"><b class="v">${num(L.otherKW, 1)}</b><i> kW</i></td><td colspan="4" class="c-rest"></td></tr>
      <tr class="sum total"><td class="c-no"></td><th scope="row" class="c-name">合计 = 产线功率</th><td class="c-st"></td><td class="c-p"><b class="v">${num(L.kw, 1)}</b><i> kW</i></td><td colspan="4" class="c-rest">≈ ${num(L.kw / 1000, 2)} MW</td></tr></tbody></table></div>`)}`;
  },
};

// ── 设备叶子页 ──
const FIELD = { active_power: ['p', 0], load_rate: ['load', 1], temperature: ['temp', 2], vibration: ['vib', 3], current: ['cur', 4] };

export const device = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const D = snap.devices[ctx.page.code];
    const def = S.devices.find((d) => d.code === D.code);
    const L = snap.lines[D.line];
    const sel = FIELD[ctx.ui.metric] ? ctx.ui.metric : 'active_power';
    const alarm = snap.alarms.find((a) => a.code === D.code);
    const note = {
      active_power: `额定 ${num(D.ratedKW)} kW`,
      load_rate: '功率 ÷ 额定功率',
      temperature: `预警 ${LIMITS.temperature.warn} · 告警 ${LIMITS.temperature.alarm}`,
      vibration: `预警 ${LIMITS.vibration.warn} · 告警 ${LIMITS.vibration.alarm}`,
      current: `供电 ${D.voltageKV} kV`,
    };
    const metrics = METRICS.map((m) => {
      const [f] = FIELD[m.key];
      const lim = LIMITS[m.key];
      const lv = lim ? (D[f] >= lim.alarm ? 'ALARM' : D[f] >= lim.warn ? 'WARN' : '') : '';
      return `<button type="button" class="metric${lv ? ` over-${lv}` : ''}" data-act="metric" data-metric="${m.key}" aria-pressed="${m.key === sel}"><span class="ck">${m.name}${lv ? `<span class="s-${lv}">${shape(lv)}${STATUS_TEXT[lv]}</span>` : ''}</span><span class="cval"><b class="v">${num(D[f], m.digits)}</b><i>${m.unit}</i></span><span class="csub">${note[m.key]}</span></button>`;
    }).join('');
    const m = METRICS.find((x) => x.key === sel);
    const [f, idx] = FIELD[sel];
    const pts = series(S, snap.t, 3_600_000, 60, deviceMetricAt(def, idx)).map((p) => ({ x: p.t, v: p.v }));
    pts[pts.length - 1].v = D[f];
    const x0 = pts[0].x;
    const xTicks = [];
    for (let t = Math.ceil(x0 / 900_000) * 900_000; t <= snap.t; t += 900_000) xTicks.push({ x: t, label: formatSiteTime(S, t, false) });
    const lim = LIMITS[sel];
    const spec = { x0, x1: snap.t, xTicks, unit: m.unit, digits: m.digits, xName: (t) => formatSiteTime(S, t, false), series: [{ name: m.name, color: C.prod, points: pts }], limits: lim ? [{ v: lim.warn, label: `预警 ${lim.warn}`, tone: 'warn' }, { v: lim.alarm, label: `告警 ${lim.alarm}`, tone: 'alarm' }] : [] };
    const nb = neighbors(ctx.page);
    const sib = (p, dir) => (p && p.kind === 'device' ? `<a class="btn sib" href="${hrefOf(p)}">${dir < 0 ? icon('left', 16) : ''}<span><small>${dir < 0 ? '上一台' : '下一台'}</small>${esc(p.title)}</span>${dir > 0 ? icon('right', 16) : ''}</a>` : '<span></span>');
    return `${head(D.name, `${D.workshopName}${D.lineName}的第 ${D.no}/20 台 · ${TYPE[D.type] || D.type}`, `<p class="hint">编号 ${D.code}</p>`)}
    <div class="dstatus s-${D.status}">${tag(D.status)}<span>${alarm ? `<span class="v">${esc(`${alarm.metricName} ${alarm.value} ${alarm.unit}，超过${STATUS_TEXT[alarm.status]}限值 ${alarm.limit} ${alarm.unit}`)}</span><span class="nw">（${formatSiteTime(S, alarm.since, false)} 起）</span>` : D.status === 'IDLE' ? '当前待机，未在生产。' : '各项读数在限值以内。'}</span></div>
    <div class="metrics" role="group" aria-label="实时读数，点一项切换曲线">${metrics}</div>
    ${panel(`${m.name} · 近 1 小时`, `${chart('dev', 200, (w) => lineChart(spec, w, 200), `${D.name}${m.name}近 1 小时曲线，当前 ${num(D[f], m.digits)} ${m.unit}`)}${dataTable(spec, 5)}`, '<span class="hint">点上面的读数可换指标</span>')}
    ${panel(`它在哪里 · ${L.name}`, `${chart('where', window.innerWidth >= 600 ? 110 : 224, (w) => plan(snap, L.code, w, { highlight: D.code, compact: true }), `${L.name}平面图，当前设备已框出，点编号可换设备`, '', 'group')}
      <div class="sibs">${sib(nb.prev, -1)}${sib(nb.next, 1)}</div>`, more(hrefOf(pageOfLine(L.code)), '回产线页'))}
    <a class="btn primary wide" href="#/${S.slug}/3d?focus=${D.code}">${icon('cube', 18)}在三维中查看</a>`;
  },
  actions: { metric: (ctx, el) => { ctx.ui.metric = el.dataset.metric; ctx.rerender(); } },
};
