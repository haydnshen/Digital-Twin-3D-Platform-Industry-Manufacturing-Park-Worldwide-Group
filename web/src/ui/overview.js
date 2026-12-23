// 园区总览卡(桌面在左栏，窄屏收进「工具」面板)：园区切换、车间、告警、年度累计。
import { SITES } from '../model/plant-model.mjs';
import { energy, esc, mw, num, statusText, wan } from '../data/format.js';

export function createOverview({ el, onCode, onSite }) {
  el.addEventListener('click', (e) => {
    // 只认切换按钮：<html> 上也有 data-site，裸用 closest('[data-site]') 会让每次点击都整页重载
    const site = e.target.closest('button[data-site]');
    if (site) { onSite(site.dataset.site); return; }
    const item = e.target.closest('[data-code]');
    if (item) onCode(item.dataset.code);
  });
  return {
    update(snap) {
      const { site, totals } = snap;
      const year = energy(totals.year.elecMWh);
      const scroll = el.scrollTop;
      el.innerHTML = `
        <div class="site-switch" role="group" aria-label="切换园区">
          ${SITES.map((s) => `<button type="button" data-site="${s.code}" aria-pressed="${s.code === site.code}">${s.short}</button>`).join('')}
        </div>
        <p class="ov-facts">${num(site.buildings)} 栋建筑 · ${site.devices.length} 台重点设备 · ${num(site.points / 10000)} 万信号点</p>
        <h4>车间</h4>
        <div class="children">${Object.values(snap.workshops).map((w) => `<button type="button" class="child" data-code="${w.code}"><i class="dot ${w.status.toLowerCase()}"></i><span>${w.name}</span><b>${mw(w.kw)} MW</b></button>`).join('')}</div>
        <h4>告警与预警 <em>${snap.counts.ALARM} 告警 · ${snap.counts.WARN} 预警</em></h4>
        <div class="children">${snap.alarms.map((a) => `<button type="button" class="child" data-code="${a.code}"><i class="dot ${a.status.toLowerCase()}"></i><span>${esc(a.device.name)}<small>${a.device.lineName} · ${a.metricName} ${a.value} ${a.unit}</small></span><b class="st ${a.status.toLowerCase()}">${statusText(a.status)}</b></button>`).join('') || '<p class="note">当前没有告警</p>'}</div>
        <h4>本年累计 <em>第 ${totals.days} 天</em></h4>
        <dl class="year">
          <div><dt>电量</dt><dd>${year.value}<em>${year.unit}</em></dd></div>
          <div><dt>天然气</dt><dd>${wan(totals.year.gasNm3, 0)}<em>万Nm³</em></dd></div>
          <div><dt>热量</dt><dd>${wan(totals.year.heatGJ)}<em>万GJ</em></dd></div>
          <div><dt>冷量</dt><dd>${wan(totals.year.coldGJ)}<em>万GJ</em></dd></div>
          <div class="total"><dt>碳排</dt><dd>${wan(totals.year.carbonT)}<em>万tCO₂</em></dd></div>
        </dl>`;
      el.scrollTop = scroll;
    },
  };
}
