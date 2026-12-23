import { SITES } from '../../model/plant-model.mjs';
import { LEAF_COUNT, PAGE_COUNT, hrefOf } from '../../model/page-manifest.mjs';
import { esc, icon, num, shape } from '../dom.js';
import { sparkline } from '../charts.js';
import { C, SITE_NAME, dot, pageAlert, pageLive, posterMedia, siteBranches, sparkSeries, statusBar, more } from '../parts.js';

export default {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap;
    const S = snap.site;
    const root = `#/${S.slug}`;
    const sp = sparkSeries(snap);
    const live = [
      ['power', '电力', num(snap.power.mw, 1), 'MW', '总负荷', sp.power],
      ['energy', '综合能源', num(snap.energy.totalMW, 1), 'MW', '电+天然气', sp.energy],
      ['heat', '热网', num(snap.heat.steamTH, 1), 't/h', '蒸汽流量', sp.heat],
    ].map(([d, name, v, u, note, series]) => `<a class="live d-${d}" href="${root}/${d}">
      <span class="lk"><b>${name}</b><small>${note}</small></span>
      <span class="lv"><b class="v">${v}</b><i>${u}</i></span>
      <span class="ls">${sparkline(series, C[d], 80, 34)}</span><span class="go">${icon('right', 16)}</span></a>`).join('');
    const c = snap.counts;
    const workshops = Object.values(snap.workshops);
    const oee = workshops.reduce((n, w) => n + w.oee, 0) / workshops.length;
    return `<div class="home">
    <section class="hero">
      <div class="h-intro">
        <h1 tabindex="-1">EMS 数字孪生</h1><p class="tagline">园区能源与生产实时总览</p>
      </div>
      <div class="h-pick">
        <div class="seg" role="group" aria-label="选择园区">${SITES.map((s) => `<button type="button" data-act="site" data-site="${s.code}" aria-pressed="${s.code === S.code}">${SITE_NAME[s.slug]}<span>园区</span></button>`).join('')}</div>
        <p class="sum">${esc(S.tag.split('·')[0].trim())} · ${S.workshops.length} 车间 ${S.lines.length} 产线 · ${S.devices.length} 台设备 <a href="${root}/alarms">${shape('ALARM', 9)}告警 <span class="v">${snap.counts.ALARM}</span></a></p>
      </div>
      <div class="h-cards">${live}</div>
      <div class="h-actions">
        <a class="btn primary" href="${root}">开始浏览（无需登录）</a>
        <a class="btn" href="#/toc">查看全部 ${PAGE_COUNT} 页目录</a>
      </div>
      <figure class="h-poster" data-keep data-key="poster-${S.slug}">${posterMedia(S, true)}<a class="see3d" href="${root}/3d">${icon('cube', 18)}看三维</a></figure>
    </section>
    <section class="h-row">
      <a class="panel tap" href="${root}/alarms"><div class="pt"><h2>告警中心</h2><span class="more">查看${icon('right', 16)}</span></div>
        <p class="bignums"><span class="s-ALARM">${shape('ALARM', 14)}<b class="v">${c.ALARM}</b> 告警</span><span class="s-WARN">${shape('WARN', 14)}<b class="v">${c.WARN}</b> 预警</span></p>
        ${snap.alarms[0] ? `<p class="hint">${esc(snap.alarms[0].device.workshopName)} · ${esc(snap.alarms[0].device.name)}：${esc(snap.alarms[0].metricName)} <span class="v">${snap.alarms[0].value}</span> ${snap.alarms[0].unit}</p>` : ''}</a>
      <a class="panel tap d-prod" href="${root}/prod"><div class="pt"><h2>生产状态</h2><span class="more">平均 OEE <b class="v">${num(oee, 1)}%</b>${icon('right', 16)}</span></div>${statusBar(c)}</a>
    </section>
    <section class="h-dir">
      <div class="pt"><h2>目录预览</h2>${more('#/toc', '打开完整目录')}</div>
      <div class="dir">${siteBranches().map((b) => {
        const sn = ctx.snapOf(b.site.code);
        return `<div class="dircol"><a class="dirhead" href="${hrefOf(b.page)}"><span class="no">${b.page.no}</span><b>${esc(b.page.title)}</b>${dot(pageAlert(b.page, sn))}<span class="lv v">${pageLive(b.page, sn)}</span></a>
        <ul>${b.children.map((p) => `<li><a href="${hrefOf(p)}"><span class="no">${p.no}</span><span>${esc(p.title)}</span>${dot(pageAlert(p, sn))}<span class="lv v">${pageLive(p, sn)}</span></a></li>`).join('')}</ul></div>`;
      }).join('')}</div>
      <p class="h-total"><a href="#/toc"><b>${PAGE_COUNT}</b> 页 + <b>${LEAF_COUNT}</b> 台设备</a> · <a href="#/about">数据说明</a></p>
    </section></div>`;
  },
};
