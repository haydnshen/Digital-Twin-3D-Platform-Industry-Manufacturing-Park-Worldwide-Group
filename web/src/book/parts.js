// 各页共用的界面积木与取数助手
import { FACTOR, SITES, formatSiteTime, getSite, localDayStart, meterAt, siteMWAt } from '../model/plant-model.mjs';
import { PAGES, getPage } from '../model/page-manifest.mjs';
import { esc, icon, num, shape } from './dom.js';
import { history } from './history.js';

export const C = { power: '#1f9ce0', energy: '#2fad74', heat: '#d88a1e', prod: '#9a79e3', muted: '#7d8b99' };
export const SITE_NAME = { sz: '苏州', de: '德国' };
export const slugOf = (code) => getSite(code).slug;
export const domainOf = (p) => {
  const seg = p.id.split('/')[1] || '';
  return { power: 'power', energy: 'energy', heat: 'heat', prod: 'prod' }[seg] || '';
};

export const head = (title, lede, extra = '') => `<header class="ph"><h1 tabindex="-1">${esc(title)}</h1><p class="lede">${esc(lede)}</p>${extra}</header>`;

/** 指标卡：有子页时整卡是链接 */
export function card({ href, label, value, unit = '', sub = '', extra = '', domain = '', key }) {
  const inner = `<span class="ck">${esc(label)}${href ? `<span class="go">${icon('right', 16)}</span>` : ''}</span>
  <span class="cval"><b class="v">${value}</b>${unit ? `<i>${esc(unit)}</i>` : ''}</span>
  ${sub ? `<span class="csub">${sub}</span>` : ''}${extra}`;
  const cls = `card${domain ? ` d-${domain}` : ''}`;
  return href ? `<a class="${cls}" href="${href}"${key ? ` data-key="${key}"` : ''}>${inner}</a>` : `<div class="${cls}">${inner}</div>`;
}
export const cards = (list, cls = '') => `<div class="cards ${cls}">${list.join('')}</div>`;
export const panel = (title, body, more = '') => `<section class="panel"><div class="pt"><h2>${esc(title)}</h2>${more}</div>${body}</section>`;
export const more = (href, text) => `<a class="more" href="${href}">${esc(text)}${icon('right', 16)}</a>`;

export function statusBar(counts) {
  const order = ['RUN', 'IDLE', 'WARN', 'ALARM'];
  const text = { RUN: '运行', IDLE: '待机', WARN: '预警', ALARM: '告警' };
  return `<div class="share st" aria-hidden="true">${order.map((s) => (counts[s] ? `<i class="bg-${s}" style="flex:${counts[s]} 1 0"></i>` : '')).join('')}</div>
  <ul class="legend">${order.map((s) => `<li>${shape(s)}${text[s]} <b class="v">${counts[s]}</b></li>`).join('')}</ul>`;
}

export const worstOf = (counts) => (counts?.ALARM ? 'ALARM' : counts?.WARN ? 'WARN' : null);
/** 某页(分支)当前最严重的状态，用于树上的小标记 */
export function pageAlert(p, snap) {
  if (p.kind === 'device') { const s = snap.devices[p.code].status; return s === 'ALARM' || s === 'WARN' ? s : null; }
  if (p.kind === 'line') return worstOf(snap.lines[p.code].counts);
  if (p.kind === 'workshop') return worstOf(snap.workshops[p.code].counts);
  if (p.kind === 'site' || p.kind === 'alarms' || p.kind === 'prod') return worstOf(snap.counts);
  return null;
}
export const dot = (s) => (s ? `<span class="dot" title="${s === 'ALARM' ? '有告警' : '有预警'}">${shape(s, 8)}<span class="sr">${s === 'ALARM' ? '有告警' : '有预警'}</span></span>` : '');

/** 目录里每一页旁边的一个实时数 */
export function pageLive(p, snap) {
  const e = snap.energy;
  switch (p.kind) {
    case 'site': case 'power': case 'power-load': case 'power-split': return `${num(snap.power.mw, 1)} MW`;
    case 'scene': return `${snap.site.workshops.length} 车间`;
    case 'alarms': return `${snap.alarms.length} 条`;
    case 'power-transformers': return `${num(snap.power.transformerLoad, 1)}%`;
    case 'power-quality': return `${num(snap.power.freq, 2)} Hz`;
    case 'energy': return `${num(e.totalMW, 1)} MW`;
    case 'energy-gas': return `${num(e.gasNm3h)} Nm³/h`;
    case 'energy-cold': return `${num(e.coldMW, 1)} MW`;
    case 'energy-water': return `${num(e.waterTH)} t/h`;
    case 'energy-carbon': return `${num(e.carbonTH, 1)} tCO₂/h`;
    case 'heat': case 'heat-balance': return `${num(snap.heat.steamTH, 1)} t/h`;
    case 'heat-stations': return `${num(snap.heat.heatStations.reduce((n, h) => n + h.heatMW, 0), 1)} MW`;
    case 'prod': return `${snap.counts.RUN} 台运行`;
    case 'workshop': return `${num(snap.workshops[p.code].kw / 1000, 1)} MW`;
    case 'line': return `${num(snap.lines[p.code].kw / 1000, 2)} MW`;
    case 'device': return `${num(snap.devices[p.code].p, 1)} kW`;
    default: return '';
  }
}
export const sitePage = (site, sub) => getPage(sub ? `${site.slug}/${sub}` : site.slug);
export const topPages = () => getPage('home').children.map(getPage);
export const siteBranches = () => SITES.map((s) => ({ site: s, page: getPage(s.slug), children: getPage(s.slug).children.map(getPage) }));
export const allPages = PAGES;

// ── 趋势 ──
const MIN = 60_000;
const HOUR = 3_600_000;
const hhmm = (site, t) => formatSiteTime(site, t, false);
/** 最近 N 小时：返回 {points, x0, x1, xTicks, xName}；末点 = 当前实时值 */
export function recent(site, { key, fn, end, hours, stepMin, live, sync }) {
  const step = stepMin * MIN;
  const last = Math.floor((end - 1) / step) * step;
  const n = Math.round((hours * 60) / stepMin);
  const times = Array.from({ length: n - 1 }, (_, i) => last - (n - 2 - i) * step);
  const values = sync ? times.map((t) => fn(site, t)) : history(`${key}:${site.code}`, times, (t) => fn(site, t));
  const points = times.map((t, i) => ({ x: t, v: values[i] }));
  points.push({ x: end, v: live });
  const x0 = times[0];
  const every = Math.max(1, Math.round(hours / 4)) * HOUR;
  const xTicks = [];
  for (let t = Math.ceil(x0 / every) * every; t <= end; t += every) xTicks.push({ x: t, label: hhmm(site, t) });
  return { points, x0, x1: end, xTicks, xName: (t) => hhmm(site, t) };
}
export const gasMWAt = (site, t) => (meterAt(6)(site, t) * FACTOR.gasKwhPerNm3) / 1000;
/** 首页/园区页迷你线：近 6 小时 */
export function sparkSeries(snap) {
  const site = snap.site;
  const base = { end: snap.t, hours: 6, stepMin: 10 };
  const power = recent(site, { ...base, key: 'mw', fn: siteMWAt, live: snap.power.mw }).points.map((p) => p.v);
  const gas = recent(site, { ...base, fn: gasMWAt, live: snap.energy.gasMW, sync: true }).points.map((p) => p.v);
  const heat = recent(site, { ...base, fn: meterAt(3), live: snap.heat.steamTH, sync: true }).points.map((p) => p.v);
  return { power, energy: power.map((v, i) => (v === undefined ? undefined : v + gas[i])), heat };
}
/** 今日与昨日负荷(x = 当地时刻，单位小时) */
export function dayLoad(snap) {
  const site = snap.site;
  const step = 15 * MIN;
  const start = localDayStart(site, snap.t);
  const yTimes = Array.from({ length: 97 }, (_, i) => start - 24 * HOUR + i * step);
  const tTimes = [];
  for (let t = start; t < snap.t; t += step) tTimes.push(t);
  const fn = (t) => siteMWAt(site, t);
  const tv = history(`mw:${site.code}`, tTimes, fn);
  const yv = history(`mw:${site.code}`, yTimes, fn);
  const today = tTimes.map((t, i) => ({ x: (t - start) / HOUR, v: tv[i] }));
  today.push({ x: (snap.t - start) / HOUR, v: snap.power.mw });
  const yesterday = yTimes.map((t, i) => ({ x: i / 4, v: yv[i] }));
  const clock = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60) % 60).padStart(2, '0')}`;
  return {
    pending: tv.includes(undefined) || yv.includes(undefined),
    spec: {
      x0: 0, x1: 24, unit: 'MW', digits: 1, xName: clock,
      xTicks: [0, 6, 12, 18, 24].map((h) => ({ x: h, label: `${String(h).padStart(2, '0')}:00` })),
      series: [{ name: '昨日', color: C.muted, muted: true, points: yesterday }, { name: '今日', color: C.power, area: false, points: today }],
    },
  };
}
export const seriesLegend = (list) => `<ul class="legend">${list.map((s) => `<li><i class="line" style="background:${s.color}"></i>${esc(s.name)}</li>`).join('')}</ul>`;

// ── 三维海报(缺图时显示车间示意图) ──
const broken = new Set();
function schematic(site) {
  const spots = [[1, 1, 3.4, 2.2], [5.2, 1, 3.4, 2.2], [9.4, 1, 3.4, 2.2], [2.6, 4.6, 4, 2.4], [7.6, 4.6, 4, 2.4]];
  const iso = (u, v, z = 0) => [292 + (u - v) * 36, 46 + (u + v) * 20 - z];
  const poly = (pts, cls) => `<path class="${cls}" d="M${pts.map((p) => p.map((n) => Math.round(n)).join(' ')).join('L')}Z"/>`;
  let o = `<svg class="schematic" viewBox="120 16 612 412" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(site.short)}车间示意图">`;
  for (let i = -1; i <= 15; i += 1.5) { o += `<path class="gl" d="M${iso(i, -1).join(' ')}L${iso(i, 9).join(' ')}"/>`; }
  for (let j = -1; j <= 9; j += 1.5) { o += `<path class="gl" d="M${iso(-1, j).join(' ')}L${iso(15, j).join(' ')}"/>`; }
  site.workshops.forEach((w, i) => {
    const [u, v, a, b] = spots[i];
    const h = 14 + w.share * 190;
    o += poly([iso(u, v + b), iso(u + a, v + b), iso(u + a, v + b, h), iso(u, v + b, h)], 'f1')
      + poly([iso(u + a, v), iso(u + a, v + b), iso(u + a, v + b, h), iso(u + a, v, h)], 'f2')
      + poly([iso(u, v, h), iso(u + a, v, h), iso(u + a, v + b, h), iso(u, v + b, h)], 'f3');
    const [x, y] = iso(u + a / 2, v + b / 2, h);
    o += `<text x="${Math.round(x)}" y="${Math.round(y) + 5}" text-anchor="middle">${esc(w.name)}</text>`;
  });
  return `${o}</svg>`;
}
export function posterMedia(site, eager = false) {
  const src = `${import.meta.env.BASE_URL}posters/${site.slug}.webp`;
  return `<div class="media">${schematic(site)}${broken.has(src) ? '' : `<img class="poster-img" src="${src}" width="1600" height="900" alt="${esc(site.short)}三维鸟瞰图" decoding="async" ${eager ? '' : 'loading="lazy"'}>`}</div>`;
}
export function initPosterFallback() {
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img?.classList?.contains('poster-img')) { broken.add(img.getAttribute('src')); img.remove(); }
  }, true);
  document.addEventListener('load', (e) => { if (e.target?.classList?.contains('poster-img')) e.target.classList.add('on'); }, true);
}
