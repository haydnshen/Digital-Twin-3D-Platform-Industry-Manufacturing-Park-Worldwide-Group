// 园区总览、告警中心、三维鸟瞰
import { formatSiteTime, getDevice, getLine, getSite, getWorkshop } from '../../model/plant-model.mjs';
import { hrefOf, leafPage, pageOfLine, pageOfWorkshop } from '../../model/page-manifest.mjs';
import { esc, icon, num, reducedMotion, shape, tag } from '../dom.js';
import { barList, chart, lineChart, sparkline } from '../charts.js';
import { C, card, cards, dayLoad, head, more, panel, posterMedia, seriesLegend, sparkSeries } from '../parts.js';

export const site = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const root = `#/${S.slug}`;
    const sp = sparkSeries(snap);
    const ws = Object.values(snap.workshops);
    const oee = ws.reduce((n, w) => n + w.oee, 0) / ws.length;
    const day = dayLoad(snap);
    const spark = (k) => `<span class="cspark">${sparkline(sp[k], C[k], 130, 34)}<small>近 6 小时</small></span>`;
    return `${head(S.short, `${S.short}此刻的电力、能源、热网、生产；点卡片进入对应分册。`)}
    ${cards([
      card({ href: `${root}/power`, label: '电力 · 总负荷', value: num(snap.power.mw, 1), unit: 'MW', extra: spark('power'), domain: 'power' }),
      card({ href: `${root}/energy`, label: '综合能源 · 电+气', value: num(snap.energy.totalMW, 1), unit: 'MW', extra: spark('energy'), domain: 'energy' }),
      card({ href: `${root}/heat`, label: '热网 · 蒸汽', value: num(snap.heat.steamTH, 1), unit: 't/h', extra: spark('heat'), domain: 'heat' }),
      card({ href: `${root}/prod`, label: '生产 · 平均 OEE', value: num(oee, 1), unit: '%', sub: `${snap.counts.RUN} 台运行 · ${snap.counts.IDLE} 台待机`, extra: `<span class="share st" aria-hidden="true">${['RUN', 'IDLE', 'WARN', 'ALARM'].map((k) => `<i class="bg-${k}" style="flex:${snap.counts[k]} 1 0"></i>`).join('')}</span>`, domain: 'prod' }),
    ], 'c4')}
    <div class="split2">
    ${panel('告警与预警', `<p class="bignums"><span class="s-ALARM">${shape('ALARM', 14)}<b class="v">${snap.counts.ALARM}</b> 告警</span><span class="s-WARN">${shape('WARN', 14)}<b class="v">${snap.counts.WARN}</b> 预警</span></p>
      <ul class="alist top3">${snap.alarms.slice(0, 4).map((a) => `<li data-key="${a.code}"><a href="${hrefOf(leafPage(a.device))}">${tag(a.status)}<b>${esc(a.device.name)}</b><span class="val s-${a.status}"><span class="v">${a.value}</span> ${a.unit}</span><small>${esc(a.device.workshopName)} · ${esc(a.device.lineName)}</small></a></li>`).join('')}</ul>`, more(`${root}/alarms`, '全部告警'))}
    <a class="panel tap scene-card" href="${root}/3d" data-key="s3d"><div class="pt"><h2>三维鸟瞰</h2><span class="more">进入${icon('right', 16)}</span></div><figure data-keep>${posterMedia(S)}</figure></a>
    </div>
    ${panel('今日负荷曲线', `${seriesLegend([{ name: '今日', color: C.power }, { name: '昨日', color: C.muted }])}${chart('site-day', 200, (w) => lineChart(day.spec, w, 200), `${S.short}今日与昨日总负荷曲线，当前 ${num(snap.power.mw, 1)} MW`)}`, more(`${root}/power/load`, '负荷曲线'))}`;
  },
};

export const alarms = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site;
    const list = snap.alarms.map((a) => {
      const d = a.device;
      return `<li data-key="${a.code}"><a href="${hrefOf(leafPage(d))}">
        ${tag(a.status)}<b>${esc(d.name)}</b><span class="val s-${a.status}"><span class="v">${a.value}</span> ${a.unit}</span>
        <small>${esc(d.workshopName)} · ${esc(d.lineName)}</small><small>${esc(a.metricName)}超过限值 ${a.limit} ${a.unit} · ${formatSiteTime(S, a.since, false)} 起</small></a></li>`;
    }).join('');
    const per = Object.values(snap.workshops);
    return `${head('告警中心', `${S.short}当前超过限值的设备，点一行直达这台设备。`)}
    ${cards([
      card({ label: '告警', value: `<span class="s-ALARM">${shape('ALARM', 16)}</span> ${snap.counts.ALARM}`, unit: '台' }),
      card({ label: '预警', value: `<span class="s-WARN">${shape('WARN', 16)}</span> ${snap.counts.WARN}`, unit: '台' }),
      card({ label: '运行', value: `${snap.counts.RUN}`, unit: '台', sub: `待机 ${snap.counts.IDLE} 台` }),
    ], 'row3')}
    ${panel('当前清单', list ? `<ul class="alist">${list}</ul>` : '<p class="hint">当前没有告警和预警。</p>')}
    ${panel('分布在哪个车间', `<ul class="wsdist">${per.map((w) => `<li><a href="${hrefOf(pageOfWorkshop(w.code))}"><span>${esc(w.name)} ›</span><span class="marks">${shape('ALARM').repeat(w.counts.ALARM)}${shape('WARN').repeat(w.counts.WARN)}</span><span class="v">${w.counts.ALARM + w.counts.WARN} 台</span></a></li>`).join('')}</ul>`)}`;
  },
};

// 设备/产线/车间/园区编码 → 页面
function targetOf(code) {
  const d = getDevice(code); if (d) return { page: leafPage(d), name: d.name };
  const l = getLine(code); if (l) return { page: pageOfLine(code), name: l.name };
  const w = getWorkshop(code); if (w) return { page: pageOfWorkshop(code), name: w.name };
  const s = getSite(code); if (s) return { page: { id: s.slug }, name: s.short };
  return null;
}

export const scene = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap; const S = snap.site; const root = `#/${S.slug}`;
    const focus = targetOf(ctx.query.get('focus')) ? ctx.query.get('focus') : '';
    const full = `./cockpit.html?site=${S.code}${focus ? `&focus=${encodeURIComponent(focus)}` : ''}`;
    return `${head('三维鸟瞰', focus ? `${S.short}三维场景，定位到「${targetOf(focus).name}」。` : `${S.short}的三维场景：从园区飞到车间、产线、设备。`)}
    <div class="scene" data-keep data-key="scene-${S.slug}-${focus}">
      <div class="stage">${posterMedia(S, true)}
        <div class="ov"><button type="button" class="btn primary" data-scene="load">${icon('cube', 18)}加载三维（约 1 MB）</button></div>
        <div class="prog" hidden><div class="pbar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-label="三维加载进度"><i></i></div><span class="ptext" aria-live="polite">正在打开三维场景</span>
          <p class="slow" hidden>模型较大，可先看数据页 <a class="btn small" href="${root}">看数据页</a></p></div>
        <div class="err" hidden><p class="emsg"></p><button type="button" class="btn primary small" data-scene="load">重试</button><a class="btn small" href="${root}">看数据页</a></div>
      </div>
      <p class="pick" hidden></p>
    </div>
    <p class="scene-links"><a class="btn small" href="${full}">${icon('expand', 16)}全屏打开</a><span>总负荷 <b class="v">${num(snap.power.mw, 1)}</b> MW · 告警 <b class="v">${snap.counts.ALARM}</b> · 预警 <b class="v">${snap.counts.WARN}</b></span></p>
    ${panel('在三维里可以做什么', '<ul class="rules"><li>拖动旋转、双指或滚轮缩放，鸟瞰整个园区。</li><li>点车间飞进去看产线，再点产线看设备。</li><li>点中任意对象后，场景下方给出它对应的数据页链接。</li></ul>')}
    ${panel('不进三维，直接看车间', barList(Object.values(snap.workshops).map((w) => ({ name: w.name, value: w.kw / 1000, href: hrefOf(pageOfWorkshop(w.code)) })), { unit: 'MW' }))}`;
  },
  mount(ctx, root) {
    const box = root.querySelector('.scene');
    const S = ctx.snap.site;
    const focus = targetOf(ctx.query.get('focus')) ? ctx.query.get('focus') : '';
    const stage = box.querySelector('.stage');
    const $ = (s) => box.querySelector(s);
    let frame = null; let slowT = 0; let failT = 0; let ready = false;
    const stop = () => { clearTimeout(slowT); clearTimeout(failT); };
    const drop = () => { stop(); if (frame) { frame.src = 'about:blank'; frame.remove(); frame = null; } stage.classList.remove('ready'); ready = false; };
    const fail = (text) => {
      drop();
      $('.prog').hidden = true; $('.ov').hidden = true; $('.err').hidden = false;
      $('.emsg').textContent = text || '三维场景没有加载成功。';
    };
    const setPct = (pct, text) => {
      const v = Math.max(0, Math.min(100, Number(pct) || 0));
      $('.pbar i').style.width = `${v}%`; $('.pbar').setAttribute('aria-valuenow', String(Math.round(v)));
      if (text) $('.ptext').textContent = v ? `${text} · ${Math.round(v)}%` : String(text);
    };
    const load = () => {
      drop();
      stage.classList.add('active');
      // 窄屏：把场景滚到顶栏下面，进度与链接条都在屏内
      if (window.innerWidth < 900) box.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
      $('.ov').hidden = true; $('.err').hidden = true; $('.prog').hidden = false; $('.slow').hidden = true; setPct(0, '正在打开三维场景');
      frame = document.createElement('iframe');
      frame.title = `${S.short}三维场景`;
      frame.allow = 'fullscreen';
      frame.src = `./cockpit.html?embed=1&site=${S.code}${focus ? `&focus=${encodeURIComponent(focus)}` : ''}`;
      stage.appendChild(frame);
      slowT = setTimeout(() => { if (!ready) $('.slow').hidden = false; }, 8000);
      failT = setTimeout(() => { if (!ready) fail('加载超过 30 秒，已停止。网络较慢时可以先看数据页。'); }, 30000);
    };
    const onMessage = (e) => {
      if (!frame || e.origin !== window.location.origin || e.source !== frame.contentWindow) return;
      const m = e.data;
      if (!m || m.type !== 'twin3d') return;
      if (m.phase === 'progress') setPct(m.pct, m.text);
      else if (m.phase === 'ready') { ready = true; stop(); stage.classList.add('ready'); $('.prog').hidden = true; }
      else if (m.phase === 'error') fail(typeof m.text === 'string' ? m.text : '');
      else if (m.phase === 'select') {
        const t = targetOf(String(m.code));
        const pick = $('.pick');
        pick.hidden = !t;
        if (t) { pick.textContent = ''; const a = pick.appendChild(document.createElement('a')); a.href = hrefOf(t.page); a.textContent = `打开「${t.name}」页面 ›`; }
      }
    };
    const onClick = (e) => { if (e.target.closest('[data-scene="load"]')) load(); };
    window.addEventListener('message', onMessage);
    box.addEventListener('click', onClick);
    const desktop = window.matchMedia('(min-width: 900px) and (pointer: fine)').matches;
    if (desktop && !navigator.connection?.saveData) load();
    return () => { window.removeEventListener('message', onMessage); box.removeEventListener('click', onClick); drop(); };
  },
};