import { meterAt } from '../../model/plant-model.mjs';
import { hrefOf, pageOfWorkshop } from '../../model/page-manifest.mjs';
import { esc, num } from '../dom.js';
import { barList, chart, dataTable, gauge, lineChart, shareBar } from '../charts.js';
import { C, card, cards, dayLoad, head, more, panel, recent, seriesLegend } from '../parts.js';

const dayChart = (ctx, id, height) => {
  const day = dayLoad(ctx.snap);
  return { day, html: `${seriesLegend([{ name: '今日', color: C.power }, { name: '昨日', color: C.muted }])}${chart(id, height, (w) => lineChart(day.spec, w, height), `${ctx.snap.site.short}今日与昨日总负荷曲线，当前 ${num(ctx.snap.power.mw, 1)} MW`)}` };
};

export const power = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const root = `#/${S.slug}/power`; const p = snap.power;
    const ws = Object.values(snap.workshops).reduce((n, w) => n + w.kw, 0) / 1000;
    const { html } = dayChart(ctx, 'power-day', 220);
    return `${head('电力', `${S.short}此刻用了多少电、主变带得动吗、电用到哪里去。`)}
    ${cards([
      card({ href: `${root}/load`, label: '总负荷', value: num(p.mw, 1), unit: 'MW', sub: '点开看今日与昨日曲线' }),
      card({ href: `${root}/transformers`, label: '主变负载率', value: num(p.transformerLoad, 1), unit: '%', sub: `${p.transformers.length} 台 ${S.base.transformerMVA} MVA 主变` }),
      card({ href: `${root}/split`, label: '车间用电占比', value: num((ws / p.mw) * 100, 1), unit: '%', sub: `公辅 ${num(p.puMW, 1)} MW · 其他 ${num(p.otherMW, 1)} MW` }),
      card({ href: `${root}/quality`, label: '功率因数', value: num(p.pf, 3), sub: `电压 ${num(p.voltageKV, 1)} kV · 频率 ${num(p.freq, 2)} Hz` }),
    ], 'c4')}
    ${panel('今日负荷曲线', html, more(`${root}/load`, '放大看'))}`;
  },
};

export const powerLoad = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site;
    const height = window.innerWidth >= 900 ? 420 : 300;
    const { day, html } = dayChart(ctx, 'load-day', height);
    const [yd, td] = day.spec.series.map((s) => s.points.filter((x) => Number.isFinite(x.v)));
    const peak = td.reduce((a, b) => (b.v > a.v ? b : a), td[td.length - 1]);
    const nowX = td[td.length - 1].x;
    const same = yd.reduce((a, b) => (Math.abs(b.x - nowX) < Math.abs(a.x - nowX) ? b : a), yd[0] || { x: 0, v: NaN });
    const delta = day.pending || !same ? null : ((snap.power.mw - same.v) / same.v) * 100;
    return `${head('负荷曲线', `${S.short}今天到现在的总负荷，和昨天 24 小时对比；还没到的时刻不画。`)}
    ${cards([
      card({ label: '当前负荷', value: num(snap.power.mw, 1), unit: 'MW', sub: delta === null ? '较昨日同一时刻：计算中' : `较昨日同一时刻 ${delta >= 0 ? '+' : ''}${num(delta, 1)}%` }),
      card({ label: '今日最高', value: day.pending ? '—' : num(peak.v, 1), unit: 'MW', sub: day.pending ? '计算中' : `出现在 ${day.spec.xName(peak.x)}` }),
      card({ label: '今日用电', value: num(snap.totals.today.elecMWh / 10), unit: '万kWh', sub: `昨日全天 ${num(snap.totals.yesterday.elecMWh / 10)} 万kWh` }),
    ], 'c3')}
    ${panel('24 小时负荷（当地时间）', `${html}${dataTable(day.spec, 4)}`)}`;
  },
};

export const powerTransformers = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const list = snap.power.transformers;
    return `${head('主变压器', `${list.length} 台主变各自带了多少负荷、油温多少。负载率 = 视在功率 ÷ 额定容量。`)}
    <div class="gauges">${list.map((t) => `<div class="card gbox"><span class="ck">${esc(t.name)}</span>${gauge({ value: t.load, min: 0, max: 100, digits: 1, unit: '%', color: C.power, label: `${t.name} 负载率`, hi: '100%' })}<span class="csub">${num(t.mw, 1)} MW · 油温 <b class="v">${num(t.oilTemp, 1)}</b> °C</span></div>`).join('')}</div>
    ${panel('逐台读数', `<p class="hint">合计按未舍入的读数计算，各行相加末位可能有出入。</p><div class="tw"><table><thead><tr><th>主变</th><th>有功 MW</th><th>视在 MVA</th><th>额定 MVA</th><th>负载率 %</th><th>油温 °C</th></tr></thead><tbody>${list.map((t) => `<tr><th scope="row">${esc(t.name)}</th><td class="v">${num(t.mw, 2)}</td><td class="v">${num(t.mva, 1)}</td><td>${t.ratedMVA}</td><td class="v">${num(t.load, 1)}</td><td class="v">${num(t.oilTemp, 1)}</td></tr>`).join('')}<tr class="sum"><th scope="row">合计</th><td class="v">${num(list.reduce((n, t) => n + t.mw, 0), 2)}</td><td class="v">${num(snap.power.mva, 1)}</td><td>${list.reduce((n, t) => n + t.ratedMVA, 0)}</td><td class="v">${num(snap.power.transformerLoad, 1)}</td><td>—</td></tr></tbody></table></div>`)}`;
  },
};

export const powerSplit = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const p = snap.power;
    const ws = Object.values(snap.workshops);
    const wsMW = ws.reduce((n, w) => n + w.kw, 0) / 1000;
    const items = [...ws.map((w) => ({ name: w.name, value: w.kw / 1000, href: hrefOf(pageOfWorkshop(w.code)) })), { name: '公辅系统', value: p.puMW }, { name: '其他单体', value: p.otherMW }];
    return `${head('用电分项', `${S.short}总负荷 ${num(p.mw, 1)} MW 分给了谁；车间可点进去看产线。`)}
    ${panel('大类占比', shareBar([{ name: '车间', value: wsMW, color: C.prod }, { name: '公辅', value: p.puMW, color: C.power }, { name: '其他单体', value: p.otherMW, color: C.muted }], 'MW'))}
    ${panel('逐项（从车间到公辅）', barList(items, { unit: 'MW', total: p.mw }))}
    ${panel('表格', `<p class="hint">合计按未舍入的读数计算，各行相加末位可能有出入。</p><div class="tw"><table><thead><tr><th>分项</th><th>MW</th><th>占比</th></tr></thead><tbody>${items.map((i) => `<tr><th scope="row">${esc(i.name)}</th><td class="v">${num(i.value, 2)}</td><td class="v">${num((i.value / p.mw) * 100, 1)}%</td></tr>`).join('')}<tr class="sum"><th scope="row">合计（园区总负荷）</th><td class="v">${num(p.mw, 2)}</td><td>100%</td></tr></tbody></table></div>`)}`;
  },
};

export const powerQuality = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const p = snap.power; const b = S.base;
    const trend = (id, name, unit, digits, idx, live) => {
      const r = recent(S, { fn: meterAt(idx), end: snap.t, hours: 6, stepMin: 5, live, sync: true });
      const spec = { ...r, unit, digits, series: [{ name, color: C.power, points: r.points }] };
      return panel(`${name} · 近 6 小时`, chart(id, 170, (w) => lineChart(spec, w, 170), `${name}近 6 小时曲线，当前 ${num(live, digits)} ${unit}`));
    };
    const dev = (v, n) => `${v >= n ? '+' : ''}${num(((v - n) / n) * 100, 2)}%`;
    const g = (label, value, digits, unit, min, max, sub, lo, hi) => `<div class="card gbox"><span class="ck">${label}</span>${gauge({ value, min, max, digits, unit, color: C.power, label, lo, hi })}<span class="csub">${sub}</span></div>`;
    return `${head('电能质量', `${S.short}进线的电压、频率、谐波和三相不平衡；刻度是显示范围，不是限值。`)}
    <div class="gauges g5">
      ${g('电压', p.voltageKV, 1, 'kV', b.voltageKV * 0.98, b.voltageKV * 1.02, `额定 ${b.voltageKV} kV，偏差 ${dev(p.voltageKV, b.voltageKV)}`, num(b.voltageKV * 0.98, 0), num(b.voltageKV * 1.02, 0))}
      ${g('频率', p.freq, 3, 'Hz', b.freq - 0.1, b.freq + 0.1, `额定 ${b.freq} Hz`, num(b.freq - 0.1, 1), num(b.freq + 0.1, 1))}
      ${g('功率因数', p.pf, 3, '', 0.9, 1, '越接近 1 越好', '0.90', '1.00')}
      ${g('电压总谐波', p.thdU, 2, '%', 0, 5, '占基波的百分比', '0', '5%')}
      ${g('三相不平衡度', p.unbalance, 2, '%', 0, 5, '越低越好', '0', '5%')}
    </div>
    <div class="split2">${trend('q-v', '电压', 'kV', 1, 1, p.voltageKV)}${trend('q-f', '频率', 'Hz', 3, 2, p.freq)}</div>`;
  },
};
