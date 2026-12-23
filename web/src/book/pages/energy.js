// 综合能源与热网
import { FACTOR, meterAt } from '../../model/plant-model.mjs';
import { big, esc, num } from '../dom.js';
import { barList, chart, dataTable, gauge, lineChart, sankey, shareBar } from '../charts.js';
import { C, card, cards, head, panel, recent } from '../parts.js';

const gasMW = (nm3) => (nm3 * FACTOR.gasKwhPerNm3) / 1000;
const bigCard = (label, v, unit, sub) => { const b = big(v); return card({ label, value: b.v, unit: `${b.p}${unit}`, sub }); };
function trend(snap, { id, title, idx, live, unit, digits, color, hours = 24, height = 220 }) {
  const r = recent(snap.site, { fn: meterAt(idx), end: snap.t, hours, stepMin: 15, live, sync: true });
  const spec = { ...r, unit, digits, series: [{ name: title, color, area: false, points: r.points }] };
  return panel(`${title} · 近 ${hours} 小时`, `${chart(id, height, (w) => lineChart(spec, w, height), `${title}近 ${hours} 小时曲线，当前 ${num(live, digits)} ${unit}`)}${dataTable(spec, 4)}`);
}

export const energy = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const root = `#/${S.slug}/energy`; const e = snap.energy; const p = snap.power;
    const gas = Object.fromEntries(e.gasUse.map((g) => [g.name, gasMW(g.value)]));
    const wsMW = Object.values(snap.workshops).reduce((n, w) => n + w.kw, 0) / 1000;
    const sources = [{ name: '电力', value: p.mw, color: C.power }, { name: '天然气', value: e.gasMW, color: C.energy }];
    const targets = [{ name: '车间', value: wsMW + gas['工艺直燃'] }, { name: '公辅', value: p.puMW + gas['蒸汽锅炉'] }, { name: '其他', value: p.otherMW + gas['食堂与其他'] }];
    const links = [[0, 0, wsMW], [0, 1, p.puMW], [0, 2, p.otherMW], [1, 0, gas['工艺直燃']], [1, 1, gas['蒸汽锅炉']], [1, 2, gas['食堂与其他']]].map(([from, to, value]) => ({ from, to, value }));
    const height = window.innerWidth >= 900 ? 340 : 280;
    return `${head('综合能源', `${S.short}电和天然气进来、分到车间与公辅；线越粗，用得越多。`)}
    ${panel(`能流图 · 合计 ${num(e.totalMW, 1)} MW`, `${chart('sankey', height, (w) => sankey({ sources, targets, links, unit: 'MW' }, w, height), `能流图：电力 ${num(p.mw, 1)} MW 与天然气 ${num(e.gasMW, 1)} MW 分配到车间、公辅、其他`)}
      <p class="hint">天然气按 ${FACTOR.gasKwhPerNm3} kWh/Nm³ 折算。工艺直燃计入车间，蒸汽锅炉计入公辅，食堂与其他计入其他。各项四舍五入，相加末位可能与合计差 0.1。</p>`)}
    ${cards([
      card({ href: `#/${S.slug}/power`, label: '电力', value: num(p.mw, 1), unit: 'MW', domain: 'power' }),
      card({ href: `${root}/gas`, label: '天然气', value: num(e.gasNm3h), unit: 'Nm³/h' }),
      card({ href: `${root}/cold`, label: '供冷', value: num(e.coldMW, 1), unit: 'MW' }),
      card({ href: `${root}/water`, label: '用水', value: num(e.waterTH), unit: 't/h' }),
      card({ href: `${root}/carbon`, label: '碳排', value: num(e.carbonTH, 1), unit: 'tCO₂/h' }),
    ], 'c5')}`;
  },
};

export const energyGas = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const e = snap.energy;
    return `${head('天然气', `${S.short}此刻的燃气流量，以及这些气烧到了哪里。`)}
    ${cards([
      card({ label: '当前流量', value: num(e.gasNm3h), unit: 'Nm³/h' }),
      card({ label: '折合功率', value: num(e.gasMW, 1), unit: 'MW' }),
      bigCard('今日用气', snap.totals.today.gasNm3, 'Nm³', `昨日全天 ${num(snap.totals.yesterday.gasNm3 / 1e4, 1)} 万Nm³`),
    ], 'c3')}
    ${panel('气去哪了', barList(e.gasUse, { unit: 'Nm³/h', digits: 0, total: e.gasNm3h }))}
    ${trend(snap, { id: 'gas', title: '燃气流量', idx: 6, live: e.gasNm3h, unit: 'Nm³/h', digits: 0, color: C.energy })}`;
  },
};

export const energyCold = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const e = snap.energy;
    const power = e.chillers.reduce((n, c) => n + c.powerMW, 0);
    return `${head('供冷', `${S.short}冷水机组出了多少冷、花了多少电；能效比(COP)越高越省电。`)}
    ${cards([
      card({ label: '总供冷', value: num(e.coldMW, 1), unit: 'MW' }),
      card({ label: '机组耗电', value: num(power, 2), unit: 'MW' }),
      card({ label: '综合能效比', value: num(e.coldMW / power, 2), unit: 'COP' }),
    ], 'c3')}
    <div class="gauges g3">${e.chillers.map((c) => `<div class="card gbox"><span class="ck">${esc(c.name)}</span>${gauge({ value: c.cop, min: 3, max: 7, digits: 2, unit: 'COP', color: C.energy, label: `${c.name} 能效比` })}<span class="csub">供冷 <b class="v">${num(c.coldMW, 1)}</b> MW</span></div>`).join('')}</div>
    ${panel('逐台读数', `<div class="tw"><table><thead><tr><th>机组</th><th>供冷 MW</th><th>耗电 MW</th><th>COP</th><th>供水 °C</th><th>回水 °C</th></tr></thead><tbody>${e.chillers.map((c) => `<tr><th scope="row">${esc(c.name.replace('冷水', ''))}</th><td class="v">${num(c.coldMW, 1)}</td><td class="v">${num(c.powerMW, 2)}</td><td class="v">${num(c.cop, 2)}</td><td class="v">${num(c.supplyC, 1)}</td><td class="v">${num(c.returnC, 1)}</td></tr>`).join('')}</tbody></table></div>`)}
    ${trend(snap, { id: 'cold', title: '供冷功率', idx: 8, live: e.coldMW, unit: 'MW', digits: 1, color: C.energy })}`;
  },
};

export const energyWater = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const e = snap.energy;
    return `${head('用水', `${S.short}此刻每小时用多少水，用在什么地方。`)}
    ${cards([
      card({ label: '当前流量', value: num(e.waterTH), unit: 't/h' }),
      bigCard('今日用水', snap.totals.today.waterT, 't', `昨日全天 ${num(snap.totals.yesterday.waterT / 1e4, 2)} 万t`),
      bigCard('本年累计', snap.totals.year.waterT, 't', `今年第 ${snap.totals.days} 天`),
    ], 'c3')}
    ${panel('水去哪了', barList(e.waterUse, { unit: 't/h', digits: 0, total: e.waterTH }))}
    ${trend(snap, { id: 'water', title: '用水流量', idx: 7, live: e.waterTH, unit: 't/h', digits: 0, color: C.energy })}`;
  },
};

export const energyCarbon = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const T = snap.totals;
    const split = (t) => [{ name: '外购电力', value: t.elecMWh * FACTOR.gridTco2PerMWh, color: C.power }, { name: '天然气燃烧', value: t.gasNm3 * FACTOR.gasTco2PerNm3, color: C.energy }];
    return `${head('碳排', `${S.short}用电和烧气折算出的二氧化碳：此刻、今天、今年。`)}
    ${cards([
      card({ label: '当前排放速率', value: num(snap.energy.carbonTH, 1), unit: 'tCO₂/h' }),
      bigCard('今日累计', T.today.carbonT, 'tCO₂', `昨日全天 ${num(T.yesterday.carbonT)} tCO₂`),
      bigCard('本年累计', T.year.carbonT, 'tCO₂', `今年第 ${T.days} 天`),
    ], 'c3')}
    ${panel('今日构成', shareBar(split(T.today), 'tCO₂', 0))}
    ${panel('本年构成', shareBar(split(T.year), 'tCO₂', 0))}
    ${panel('怎么算的', `<ul class="rules"><li>电力：电量 × ${FACTOR.gridTco2PerMWh} tCO₂/MWh</li><li>天然气：用气量 × ${FACTOR.gasTco2PerNm3} tCO₂/Nm³</li></ul>`)}`;
  },
};

export const heat = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const root = `#/${S.slug}/heat`; const h = snap.heat;
    return `${head('热网', `${S.short}蒸汽母管此刻的流量、压力和温度。`)}
    ${cards([
      card({ href: `${root}/balance`, label: '蒸汽流量', value: num(h.steamTH, 1), unit: 't/h', sub: '看分到哪些车间' }),
      card({ href: `${root}/stations`, label: '热功率', value: num(h.heatMW, 1), unit: 'MW', sub: '看 3 座换热站' }),
      card({ label: '供汽压力', value: num(h.steamMPa, 2), unit: 'MPa' }),
      card({ label: '供汽温度', value: num(h.steamC, 0), unit: '°C' }),
    ], 'c4')}
    ${trend(snap, { id: 'steam', title: '蒸汽流量', idx: 3, live: h.steamTH, unit: 't/h', digits: 1, color: C.heat })}`;
  },
};

export const heatBalance = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const h = snap.heat;
    const sources = [{ name: '蒸汽锅炉', value: h.steamTH, color: C.heat }];
    const targets = h.steamUse.map((u) => ({ ...u, color: C.muted }));
    const links = targets.map((t, to) => ({ from: 0, to, value: t.value }));
    const height = 430;
    return `${head('蒸汽平衡', `锅炉出来的 ${num(h.steamTH, 1)} t/h 蒸汽，分给了哪些地方（含管网损失）。`)}
    ${panel('分配图', chart('steam-flow', height, (w) => sankey({ sources, targets, links, unit: 't/h' }, w, height), `蒸汽分配图，总量 ${num(h.steamTH, 1)} t/h`))}
    ${panel('表格', `<div class="tw"><table><thead><tr><th>去向</th><th>t/h</th><th>占比</th></tr></thead><tbody>${h.steamUse.map((u) => `<tr><th scope="row">${esc(u.name)}</th><td class="v">${num(u.value, 1)}</td><td class="v">${num((u.value / h.steamTH) * 100, 1)}%</td></tr>`).join('')}<tr class="sum"><th scope="row">合计</th><td class="v">${num(h.steamTH, 1)}</td><td>100%</td></tr></tbody></table></div>`)}`;
  },
};

export const heatStations = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const list = snap.heat.heatStations;
    const pipes = (s) => `<svg class="pipes" viewBox="0 0 240 92" role="img" aria-label="${esc(s.name)} 供水 ${s.supplyC} 摄氏度，回水 ${s.returnC} 摄氏度">
      <path d="M0 24H92" stroke="${C.heat}" stroke-width="6" fill="none"/><path d="M148 24H240" stroke="${C.heat}" stroke-width="6" fill="none"/>
      <path d="M0 68H92M148 68H240" stroke="${C.muted}" stroke-width="6" fill="none"/><rect x="92" y="10" width="56" height="72" rx="4" class="hx"/>
      <path d="M104 24l32 44M104 68l32-44" class="hxl"/>
      <text x="4" y="14" class="ax">供水</text><text x="86" y="14" text-anchor="end" class="nv">${num(s.supplyC, 1)}°C</text>
      <text x="4" y="86" class="ax">回水</text><text x="86" y="86" text-anchor="end" class="nv">${num(s.returnC, 1)}°C</text></svg>`;
    return `${head('换热站', `3 座换热站把蒸汽换成热水送出去；看供回水温度和压差。`)}
    <div class="gauges g3">${list.map((s) => `<div class="card gbox"><span class="ck">${esc(s.name)}</span><span class="cval"><b class="v">${num(s.heatMW, 1)}</b><i>MW</i></span>${pipes(s)}<span class="csub">蒸汽 <b class="v">${num(s.steamTH, 1)}</b> t/h · 压差 <b class="v">${num(s.dpMPa, 3)}</b> MPa</span></div>`).join('')}</div>
    ${panel('逐站读数', `<div class="tw"><table><thead><tr><th>换热站</th><th>蒸汽 t/h</th><th>热功率 MW</th><th>供水 °C</th><th>回水 °C</th><th>压差 MPa</th></tr></thead><tbody>${list.map((s) => `<tr><th scope="row">${esc(s.name.replace('换热站', '站'))}</th><td class="v">${num(s.steamTH, 1)}</td><td class="v">${num(s.heatMW, 1)}</td><td class="v">${num(s.supplyC, 1)}</td><td class="v">${num(s.returnC, 1)}</td><td class="v">${num(s.dpMPa, 3)}</td></tr>`).join('')}</tbody></table></div>`)}`;
  },
};
