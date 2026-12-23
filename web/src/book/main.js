// 「实时数据的书本」入口：路由、外壳(顶栏/目录树/面包屑/翻页)、实时刷新。
import './book.css';
import { SITES, getDevice, getSite } from '../model/plant-model.mjs';
import { PAGE_COUNT, breadcrumb, getPage, hrefOf, leafPage, neighbors, pageLabel, resolveRoute } from '../model/page-manifest.mjs';
import { esc, icon, morph, reducedMotion } from './dom.js';
import { initTooltips, paintCharts, resetCharts, hideTip } from './charts.js';
import { chipText, initLive, liveState, snapOf, watch } from './live.js';
import { dropPending, onHistory } from './history.js';
import { dot, initPosterFallback, pageAlert } from './parts.js';
import home from './pages/home.js';
import { toc, about } from './pages/toc.js';
import { site, alarms, scene } from './pages/site.js';
import { power, powerLoad, powerTransformers, powerSplit, powerQuality } from './pages/power.js';
import { energy, energyGas, energyCold, energyWater, energyCarbon, heat, heatBalance, heatStations } from './pages/energy.js';
import { prod, workshop, linePage, device } from './pages/prod.js';

const VIEWS = {
  home, toc, about, site, alarms, scene, power, 'power-load': powerLoad, 'power-transformers': powerTransformers, 'power-split': powerSplit, 'power-quality': powerQuality,
  energy, 'energy-gas': energyGas, 'energy-cold': energyCold, 'energy-water': energyWater, 'energy-carbon': energyCarbon,
  heat, 'heat-balance': heatBalance, 'heat-stations': heatStations, prod, workshop, line: linePage, device,
};
const APP_TITLE = 'EMS 数字孪生';
const desktop = window.matchMedia('(min-width: 900px)');
const store = {
  get: () => { try { return sessionStorage.getItem('ems.site'); } catch { return null; } },
  set: (v) => { try { sessionStorage.setItem('ems.site', v); } catch { /* 隐私模式 */ } },
};

let selected = getSite(store.get()) ? store.get() : SITES[0].code;
let current = null; // {page, view, ctx, cleanup}
const ui = { open: new Set(['home', 'sz', 'de']), q: '', metric: 'active_power' };
const treeOpen = new Set(['home', 'sz', 'de']);

const app = document.getElementById('app');
app.className = 'shell';
app.innerHTML = `
<button type="button" class="skip">跳到正文</button>
<header class="top">
  <a class="brand" href="#/" aria-label="回首页"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h8v7H3zM13 4h8v4h-8zM13 10h8v10h-8zM3 13h8v7H3z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg><b>EMS<span> 数字孪生</span></b></a>
  <a class="chip" href="#/about"><i></i><span id="chip">模拟数据</span></a>
  <a class="login" href="./cockpit.html?login=1">登录</a>
</header>
<nav class="tree" id="tree" aria-label="页面树"></nav>
<main id="main" tabindex="-1">
  <nav class="crumbs" id="crumbs" aria-label="当前位置"></nav>
  <div id="page"></div>
  <nav class="pager" id="pager" aria-label="翻页"></nav>
</main>
<nav class="tabbar" id="tabbar" aria-label="底部导航"></nav>`;
const $ = (id) => document.getElementById(id);
const els = { chip: $('chip'), tree: $('tree'), main: $('main'), crumbs: $('crumbs'), page: $('page'), pager: $('pager'), tabbar: $('tabbar') };

// ── 目录树(桌面) ──
function treeNode(p) {
  const kids = p.kind === 'line' ? getSite(p.site).lines.find((l) => l.code === p.code).devices.map(leafPage) : p.children.map(getPage);
  const open = treeOpen.has(p.id);
  const cur = current.page.id === p.id;
  const alert = p.site ? pageAlert(p, snapOf(p.site)) : null;
  const leaf = p.kind === 'device';
  return `<li data-key="${p.id}"><div class="tn${cur ? ' cur' : ''}${leaf ? ' leaf' : ''}">
    ${kids.length ? `<button type="button" data-act="tree-toggle" data-id="${p.id}" aria-expanded="${open}" aria-label="${open ? '收起' : '展开'} ${esc(p.title)}">${icon('right', 14)}</button>` : '<span class="sp"></span>'}
    <a href="${hrefOf(p)}"${cur ? ' aria-current="page"' : ''}><span class="t">${esc(p.title)}</span>${dot(alert)}<span class="no">${leaf ? `·${String(p.leafNo).padStart(2, '0')}` : p.no}</span></a></div>
    ${open && kids.length ? `<ul>${kids.map(treeNode).join('')}</ul>` : ''}</li>`;
}
function renderTree() {
  if (!desktop.matches) { els.tree.textContent = ''; return; }
  morph(els.tree, `<p class="th"><span>全部页面</span><span>页码</span></p><ul>${treeNode(getPage('home'))}</ul>`);
}
function revealInTree() {
  const el = els.tree.querySelector('.tn.cur');
  if (!el) return;
  const box = els.tree.getBoundingClientRect(); const r = el.getBoundingClientRect();
  if (r.top < box.top + 40 || r.bottom > box.bottom - 40) els.tree.scrollTop += r.top - box.top - box.height / 3;
}

// ── 外壳 ──
function renderChrome(page) {
  const trail = breadcrumb(page);
  // 窄屏层级深时只显示最后两级，其余收进「…」
  const fold = trail.length > 3 ? trail.length - 2 : 0;
  const item = (p, i) => (i === trail.length - 1 ? `<li class="here"><span aria-current="page">${esc(p.title)}</span></li>` : `<li${i < fold ? ' class="far"' : ''}><a href="${hrefOf(p)}">${esc(p.title)}</a></li>`);
  const [no, leaf] = pageLabel(page).split(' · ');
  els.crumbs.innerHTML = `<ol>${fold ? `<li class="fold"><button type="button" data-act="path" aria-expanded="false" aria-controls="path" aria-label="展开完整路径">…</button></li>` : ''}${trail.map(item).join('')}</ol><span class="pn">${leaf ? `<span class="wide">${no} · </span>${leaf}` : no}</span>${fold ? `<ul class="path" id="path" hidden>${trail.slice(0, -1).map((p, i) => `<li style="--d:${i}"><a href="${hrefOf(p)}">${esc(p.title)}</a></li>`).join('')}</ul>` : ''}`;
  const { prev, next } = neighbors(page);
  const pg = (p, dir) => (p ? `<a class="${dir < 0 ? 'prev' : 'next'}" href="${hrefOf(p)}" rel="${dir < 0 ? 'prev' : 'next'}">${dir < 0 ? icon('left') : ''}<span><small>${dir < 0 ? '上一页' : '下一页'} · ${p.kind === 'device' ? `设备 ${p.leafNo}/${p.leafTotal}` : `第 ${p.no} 页`}</small><b>${esc(p.title)}</b></span>${dir > 0 ? icon('right') : ''}</a>` : '<span></span>');
  els.pager.innerHTML = pg(prev, -1) + pg(next, 1);
  const tab = (href, ic, label, on) => (href ? `<a href="${href}"${on ? ' aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>` : `<a role="link" aria-disabled="true">${icon(ic)}<span>${label}</span></a>`);
  els.tabbar.innerHTML = tab('#/', 'home', '首页', page.id === 'home') + tab('#/toc', 'list', '目录', page.id === 'toc') + tab(prev && hrefOf(prev), 'left', '上一页') + tab(next && hrefOf(next), 'right', '下一页');
}
function updateChip() {
  const code = current?.ctx.site || selected;
  const text = chipText(code);
  if (els.chip.textContent !== text) els.chip.textContent = text;
  els.chip.parentElement.dataset.state = liveState(code).ok === false ? 'off' : liveState(code).ok ? 'on' : 'wait';
}

function makeCtx(page, query) {
  return {
    page, query, ui,
    get site() { return page?.site || selected; },
    get snap() { return snapOf(this.site); },
    snapOf, liveState,
    rerender: () => refresh(),
  };
}

// 实时数据或历史点到达：原地更新
function refresh() {
  if (!current) return;
  if (current.view) {
    hideTipIfGone();
    morph(els.page, current.view.render(current.ctx));
    paintCharts(els.page);
  }
  renderTree();
  updateChip();
}
const hideTipIfGone = () => { if (!document.querySelector('[data-hover]')) hideTip(); };

let first = true;
function route() {
  const hash = window.location.hash;
  let page = null;
  try { page = resolveRoute(hash); } catch { /* 链接里的 % 编码残缺 */ }
  const query = new URLSearchParams(hash.split('?')[1] || '');
  current?.cleanup?.();
  resetCharts();
  dropPending();
  if (page?.site) { selected = page.site; store.set(selected); }
  const view = page ? VIEWS[page.kind] : null;
  const ctx = makeCtx(page, query);
  current = { page: page || { id: '', site: null }, view, ctx, cleanup: null };
  document.body.dataset.kind = page?.kind || 'missing';
  els.main.className = page ? `k-${page.kind}${page.site ? ` d-${page.id.split('/')[1] || 'site'}` : ''}` : '';

  if (!page) {
    document.title = `没有这一页 · ${APP_TITLE}`;
    els.crumbs.innerHTML = '';
    els.page.innerHTML = `<div class="missing"><h1 tabindex="-1">没有这一页</h1><p class="lede">链接可能输错了，或这一页已经改了位置。全部 ${PAGE_COUNT} 页都能从目录找到。</p><a class="btn primary" href="#/toc">打开目录</a></div>`;
    els.pager.innerHTML = '';
    els.tabbar.innerHTML = `<a href="#/">${icon('home')}<span>首页</span></a><a href="#/toc">${icon('list')}<span>目录</span></a><a role="link" aria-disabled="true">${icon('left')}<span>上一页</span></a><a role="link" aria-disabled="true">${icon('right')}<span>下一页</span></a>`;
  } else {
    const parts = [page.title];
    if (page.kind === 'device') parts.push(getDevice(page.code).lineName);
    if (page.site && page.kind !== 'site') parts.push(getSite(page.site).short);
    document.title = page.id === 'home' ? `${APP_TITLE} · 园区能源与生产实时总览` : `${parts.join(' · ')} · ${APP_TITLE}`;
    renderChrome(page);
    els.page.innerHTML = view.render(ctx);
    // 目录树：保证当前页的上级与本页展开
    for (const p of breadcrumb(page)) if (p.id !== page.id) treeOpen.add(p.id);
    if (page.children.length || page.kind === 'line') treeOpen.add(page.id);
  }
  renderTree();
  revealInTree();
  window.scrollTo(0, 0);
  if (!first) els.page.querySelector('h1')?.focus({ preventScroll: true });
  if (!first && !reducedMotion()) els.page.animate?.([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180 });
  first = false;
  if (page) {
    paintCharts(els.page);
    current.cleanup = view.mount?.(ctx, els.page) || null;
    watch(view.sites(ctx));
  } else watch([selected]);
  updateChip();
}

// ── 事件 ──
function setPath(open) {
  const btn = els.crumbs.querySelector('[data-act="path"]');
  if (!btn) return;
  btn.setAttribute('aria-expanded', String(open));
  $('path').hidden = !open;
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('path')?.hidden !== false) return;
  setPath(false);
  els.crumbs.querySelector('[data-act="path"]').focus();
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('.path,[data-act="path"]')) setPath(false);
  if (e.target.closest('.skip')) { els.main.focus(); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, id } = el.dataset;
  if (act === 'path') { setPath($('path').hidden); return; }
  if (act === 'tree-toggle') { if (!treeOpen.delete(id)) treeOpen.add(id); renderTree(); return; }
  if (act === 'toc-toggle') { if (!ui.open.delete(id)) ui.open.add(id); refresh(); return; }
  if (act === 'toc-all' || act === 'toc-none') {
    ui.open = new Set(['home', 'sz', 'de']);
    if (act === 'toc-all') { const walk = (p) => { if (p.kind !== 'line') { ui.open.add(p.id); p.children.map(getPage).forEach(walk); } }; walk(getPage('home')); }
    refresh(); return;
  }
  if (act === 'site') {
    selected = el.dataset.site; store.set(selected);
    resetCharts(); dropPending();
    refresh();
    watch(current.view.sites(current.ctx));
    return;
  }
  current?.view?.actions?.[act]?.(current.ctx, el);
});
document.addEventListener('keydown', (e) => {
  if (!desktop.matches || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  if (e.defaultPrevented || e.target.closest?.('input,textarea,select,[data-hover],.tw,iframe') || !current?.page.kind) return;
  const n = neighbors(current.page)[e.key === 'ArrowLeft' ? 'prev' : 'next'];
  if (n) window.location.hash = hrefOf(n);
});

let resizeT = 0;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { hideTip(); paintCharts(els.page); }, 150); });
desktop.addEventListener('change', () => { renderTree(); paintCharts(els.page); });
if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';

initPosterFallback();
initTooltips();
initLive(refresh);
onHistory(refresh);
window.addEventListener('hashchange', route);
setInterval(() => { if (!document.hidden) updateChip(); }, 1000);
route();
