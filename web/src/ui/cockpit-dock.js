// 底部三舱(电力 / 综合能源 / 热网)：纯展示快照。窄屏为可横向滑动的紧凑条。
import { meterAt, series, siteMWAt } from '../model/plant-model.mjs';
import { hrefOf } from '../model/page-manifest.mjs';
import { energy, num, wan } from '../data/format.js';
import { sparkSvg } from './spark.js';

export function createCockpitDock({ el }) {
  function panel({ cls, title, page, hero, heroUnit, heroLabel, kpis, values, color }) {
    return `<section class="dock-panel ${cls}">
      <header><b>${title}</b><a href="./index.html${hrefOf(page)}">数据页 ›</a></header>
      <div class="dock-main">
        <div class="dock-hero"><span>${heroLabel}</span><b>${hero}<em>${heroUnit}</em></b></div>
        <dl>${kpis.map(([k, v, u]) => `<div><dt>${k}</dt><dd>${v}${u ? `<em>${u}</em>` : ''}</dd></div>`).join('')}</dl>
      </div>
      ${sparkSvg(values, color)}
    </section>`;
  }
  return {
    update(snap) {
      const { site, power, heat, totals } = snap;
      const values = (getter) => series(site, snap.t, 2 * 3600_000, 30, getter).map((p) => p.v);
      const today = energy(totals.today.elecMWh);
      const year = energy(totals.year.elecMWh);
      const scroll = el.scrollLeft;
      el.innerHTML = [
        panel({
          cls: 'electrical', title: '电力', page: `${site.slug}/power`, heroLabel: '总有功负荷', hero: num(power.mw, 1), heroUnit: 'MW', color: '#67e8f9',
          kpis: [['功率因数', num(power.pf, 3)], ['主变负载率', num(power.transformerLoad, 1), '%'], ['今日电量', today.value, today.unit]],
          values: values(siteMWAt),
        }),
        panel({
          cls: 'energy', title: '综合能源', page: `${site.slug}/energy`, heroLabel: '电 + 气功率', hero: num(snap.energy.totalMW, 1), heroUnit: 'MW', color: '#4ade80',
          kpis: [['天然气', num(snap.energy.gasNm3h), 'Nm³/h'], ['本年电量', year.value, year.unit], ['本年碳排', wan(totals.year.carbonT), '万tCO₂']],
          values: values(meterAt(6)),
        }),
        panel({
          cls: 'thermal', title: '热网', page: `${site.slug}/heat`, heroLabel: '蒸汽流量', hero: num(heat.steamTH, 1), heroUnit: 't/h', color: '#f59e0b',
          kpis: [['供汽压力', num(heat.steamMPa, 2), 'MPa'], ['供汽温度', num(heat.steamC), '°C'], ['本年热量', wan(totals.year.heatGJ), '万GJ']],
          values: values(meterAt(3)),
        }),
      ].join('');
      el.scrollLeft = scroll;
    },
  };
}
