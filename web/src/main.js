// 三维驾驶舱主程序：园区 → 车间 → 产线 → 设备 下钻。由 cockpit-boot.js 动态加载。
import './ui/cockpit.css';
import * as THREE from 'three/webgpu';

import { createRenderer } from './core/renderer.js';
import { createCamera, createControls, createSkyScene } from './core/scene.js';
import { createCameraRig } from './core/camera-rig.js';
import { postTwin } from './core/embed.js';
import { getSite, localSnapshot } from './model/plant-model.mjs';
import { createLiveSource } from './data/live-snapshot.js';
import { getAuthToken, getAuthUser, isAdmin, logout } from './data/auth-client.js';
import { esc, mw, num, statusText } from './data/format.js';
import { buildCampus } from './levels/campus.js';
import { createWorkshopInterior } from './levels/workshop-interior.js';
import { buildingLabel, codeOf, crumbsOf, parentOf, targetOfCode } from './levels/targets.js';
import { setupPicking } from './interaction/picking.js';
import { createLabelLayer } from './ui/labels.js';
import { createDetailPanel } from './ui/detail-panel.js';
import { createCockpitDock } from './ui/cockpit-dock.js';
import { createOverview } from './ui/overview.js';
import { buildSearchIndex, createSearch } from './ui/search.js';
import { createTopicLayers } from './ui/topic-layer-controller.js';
import { closeTopModal } from './ui/modal.js';
import { showToast } from './ui/toast.js';

const SKY = { night: [0x04070e, 0x0f1c30], day: [0x8fb4dc, 0xdbe4ee] };
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);

export async function start({ params, siteCode, buildings, roads, progress, fail }) {
  const site = getSite(siteCode);
  const embed = params.get('embed') === '1';
  const poster = params.get('poster') === '1';
  const narrow = window.matchMedia('(max-width: 1024px)');
  const shortScreen = window.matchMedia('(max-width: 1024px) and (max-height: 500px)');
  const app = $('app');
  const canvas = $('gfx');

  // ── 渲染器 ────────────────────────────────────────────────────────────────
  const { renderer, backend } = await createRenderer(canvas, { forceWebGL: params.has('webgl') });
  const lost = () => { renderer.setAnimationLoop(null); fail('浏览器回收了显卡资源，点击重试恢复', '三维显示已中断'); };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost(); });
  renderer.onDeviceLost = lost;
  $('renderer-backend').textContent = `渲染器：${backend}`;
  progress('renderer', 1);
  await nextFrame();

  // ── 场景 ──────────────────────────────────────────────────────────────────
  const live = createLiveSource(siteCode);
  let snap = live.current || localSnapshot(siteCode);
  const campusScene = createSkyScene({ top: SKY.night[0], horizon: SKY.night[1] });
  const campus = buildCampus({ buildings, roads, site });
  campusScene.add(campus.group);
  if (poster) campus.showcase();
  else campus.update(snap);
  progress('buildings', 1);
  progress('roads', 1);
  await nextFrame();

  const camera = createCamera();
  const controls = createControls(camera, canvas);
  let frames = 3;
  const invalidate = () => { frames = 3; };
  const rig = createCameraRig({ camera, controls, invalidate });
  controls.addEventListener('change', invalidate);
  controls.addEventListener('start', () => rig.cancel());

  let state = { level: 'site' };
  let interior = null;
  let imported = null; // 管理员上传/CAD 场景
  let detailOpen = false;
  let navToken = 0;
  let measure = null;
  let measuring = false;
  let dayMode = false;

  // ── 界面 ──────────────────────────────────────────────────────────────────
  document.body.classList.toggle('embed', embed);
  document.body.classList.toggle('poster', poster);
  $('brand-site').textContent = site.name;
  document.title = `${site.short}三维鸟瞰 · 数字孪生能源驾驶舱`;

  const labels = createLabelLayer({ host: $('labels'), onPick: onLabel });
  const detail = createDetailPanel({ el: $('detail'), embed, onCode: (c) => goCode(c), onClose: () => setDetail(false) });
  const dock = createCockpitDock({ el: $('dock') });
  const overview = createOverview({ el: $('overview'), onCode: (c) => { closeTools(); goCode(c); }, onSite: switchSite });
  const layers = createTopicLayers({ campus, legend: $('layer-legend'), site, embed, onChange: () => { updateFree(); renderLabels(); rig.refit(); } });
  const searchIndex = buildSearchIndex(site, campus.meta);
  createSearch({
    root: $('search'),
    items: () => searchIndex,
    onPick: (v) => {
      closeTools();
      if (v.site) { if (v.site === siteCode) go({ level: 'site' }); else switchSite(v.site); }
      else if (v.code) goCode(v.code);
      else go({ level: 'building', building: v.building });
    },
  });

  function switchSite(code) {
    if (code === siteCode) { go({ level: 'site' }); return; }
    const url = new URL(location.href);
    url.searchParams.set('site', code);
    url.searchParams.delete('focus');
    location.assign(url);
  }

  function goCode(code, opts) {
    const target = targetOfCode(site, code, campus.meta);
    if (target) return go(target, opts);
    showToast(`当前园区没有找到 ${code}`);
    return Promise.resolve();
  }

  // ── 布局：可见空白区 ──────────────────────────────────────────────────────
  const visibleRect = (el) => (el && !el.hidden && el.offsetParent !== null ? el.getBoundingClientRect() : null);
  function updateFree() {
    const W = app.clientWidth;
    const H = app.clientHeight;
    let left = 0; let top = 0; let right = W; let bottom = H;
    let column = 0; let sheet = H; // 左栏右缘、底部条顶缘(指北针与图例按它们定位)
    if (poster) { left = W * 0.38; top = H * 0.06; bottom = H * 0.78; } // 左侧留给首页文字，底部留给数据卡
    else {
      top = Math.max(visibleRect($('topbar'))?.bottom || 0, visibleRect($('hud'))?.bottom || 0);
      const ov = !narrow.matches && visibleRect($('overview'));
      if (ov) left = column = ov.right;
      const panel = visibleRect($('detail'));
      if (panel) {
        if (panel.width > W * 0.8) sheet = panel.top;
        else right = panel.left;
      }
      const dockRect = visibleRect($('dock'));
      if (dockRect) sheet = Math.min(sheet, dockRect.top);
      bottom = sheet;
    }
    // 先写 CSS 变量再量图例：图例的位置依赖这两个量
    document.documentElement.style.setProperty('--free-left', `${column}px`);
    document.documentElement.style.setProperty('--free-bottom', `${H - sheet}px`);
    const legend = !poster && visibleRect($('layer-legend'));
    if (legend) {
      if (narrow.matches) bottom = Math.min(bottom, legend.top);
      else left = legend.right;
    }
    rig.setFree({ left, top, width: Math.max(160, right - left), height: Math.max(120, bottom - top) });
  }

  let lastSize = { w: 0, h: 0 };
  function resize(refit) {
    const w = app.clientWidth || window.innerWidth;
    const h = app.clientHeight || window.innerHeight;
    // 手机地址栏收放只改少量高度，不重置用户视角
    const major = Math.abs(w - lastSize.w) > 2 || Math.abs(h - lastSize.h) > 120;
    lastSize = { w, h };
    renderer.setSize(w, h, false);
    updateFree();
    rig.resize(w, h);
    if (refit && major) frameState(0);
  }

  // ── 取景 ──────────────────────────────────────────────────────────────────
  const portrait = () => rig.free.width < rig.free.height * 0.95;
  function campusAzimuth() {
    const size = campus.box.getSize(new THREE.Vector3());
    return (!portrait() === size.x >= size.z ? 0 : -Math.PI / 2) + 0.22;
  }
  const around = (x, z, r, h) => new THREE.Box3(new THREE.Vector3(x - r, 0, z - r), new THREE.Vector3(x + r, h, z + r));

  function frameState(ms = 900) {
    if (imported) return rig.frame(imported.bbox, { azimuth: 0.6, polar: 0.85, ms });
    if (interior && state.workshop === interior.code) {
      const azimuth = portrait() ? Math.PI / 2 : 0;
      const oblique = portrait() ? 0.1 : 0.17;
      if (state.level === 'device') {
        const front = interior.devicePoint(state.device).z < interior.lineBox(state.line).getCenter(new THREE.Vector3()).z;
        return rig.frame(interior.deviceBox(state.device), { azimuth: front ? 0.58 : Math.PI - 0.58, polar: 0.92, margin: -0.06, ms });
      }
      // 横屏把产线斜着放进画面：机台更大，两排标签自然错开
      if (state.level === 'line') return rig.frame(interior.lineBox(state.line), { azimuth: portrait() ? azimuth : 0.98, polar: portrait() ? 0.6 : 0.78, margin: portrait() ? 0.02 : -0.02, ms });
      // 横屏时产线标签挂在左侧线头，取景盒向左多留一条
      const box = portrait() ? interior.box : interior.box.clone().expandByPoint(new THREE.Vector3(interior.box.min.x - 11, 0, 0));
      return rig.frame(box, { azimuth: azimuth + oblique, polar: portrait() ? 0.55 : 0.76, margin: -0.02, ms });
    }
    if (state.level === 'building') {
      const m = campus.meta[state.building];
      return rig.frame(around(m.x, m.z, Math.max(110, m.radius * 2.2), 50), { azimuth: campusAzimuth(), polar: 0.8, ms });
    }
    if (state.workshop) {
      const w = campus.workshopByCode.get(state.workshop);
      return rig.frame(around(w.meta.x, w.meta.z, w.radius * 1.3, w.height), { azimuth: campusAzimuth(), polar: 0.85, ms });
    }
    if (poster) return rig.frame(campus.box, { azimuth: campusAzimuth() + 0.14, polar: 0.98, margin: -0.08, ms });
    return rig.frame(campus.box, { azimuth: campusAzimuth(), polar: portrait() ? 0.72 : 0.86, margin: portrait() ? 0.08 : 0.03, ms });
  }

  // ── 标签 ──────────────────────────────────────────────────────────────────
  const statusLine = (status, value) => `<span><i class="dot ${status.toLowerCase()}"></i>${value}${status === 'RUN' ? '' : ` · ${statusText(status)}`}</span>`;
  const rank = { ALARM: 4, WARN: 3, IDLE: 1, RUN: 0 };

  function renderLabels() {
    const list = [];
    if (poster || imported) { labels.clear(); return; }
    if (!interior) {
      campus.workshops.forEach((w) => {
        const d = snap.workshops[w.code];
        list.push({ id: `w:${w.code}`, anchor: w.anchor, required: true, priority: 10 + rank[d.status], cls: `zone ${d.status.toLowerCase()}`, html: `<b>${w.name}</b>${statusLine(d.status, `${mw(d.kw)} MW`)}` });
      });
      if (state.level === 'building') {
        const m = campus.meta[state.building];
        list.push({ id: `b:${m.index}`, anchor: new THREE.Vector3(m.x, m.height * 2.2 + 4, m.z), required: true, priority: 30, cls: 'picked', html: `<b>${esc(buildingLabel(m))}</b><span>高 ${num(m.height)} m · 计入其他单体</span>` });
      }
      if (layers.active) list.push(...layers.labels());
    } else {
      const workshop = site.workshops.find((w) => w.code === interior.code);
      const alongX = portrait();
      workshop.lines.forEach((l) => {
        if (state.line && l.code !== state.line) return;
        if (state.level === 'device') return;
        const d = snap.lines[l.code];
        list.push({ id: `l:${l.code}`, anchor: interior.lineAnchor(l.code, alongX), dir: alongX ? 'down' : state.level === 'line' ? 'up' : 'left', required: true, priority: 20, cls: `zone line ${d.status.toLowerCase()}`, html: `<b>${l.name}</b>${statusLine(d.status, `${mw(d.kw, 2)} MW`)}` });
      });
      workshop.lines.flatMap((l) => l.devices).forEach((dev) => {
        const d = snap.devices[dev.code];
        const selected = state.device === dev.code;
        const inLine = state.line === dev.line;
        const hot = d.status === 'ALARM' || d.status === 'WARN';
        if (!selected && !(state.level === 'line' && inLine) && !(state.level === 'workshop' && hot)) return;
        const back = interior.deviceSide(dev.code) < 0;
        const dir = state.level !== 'line' ? 'up' : back ? 'right' : 'left';
        list.push({ id: `d:${dev.code}`, anchor: interior.deviceAnchor(dev.code), dir, required: selected, priority: selected ? 30 : rank[d.status] + (dev.no % 2), cls: `device ${d.status.toLowerCase()} ${selected ? 'picked' : ''}`, html: `<b>${dev.name}</b><span>${d.status === 'RUN' ? `${num(d.p)} kW` : statusText(d.status)}</span>` });
      });
    }
    labels.set(list);
    invalidate();
  }

  function onLabel(id) {
    const [kind, code] = id.split(':');
    if (kind === 'station') layers.openStation(code);
    else if (kind === 'b') setDetail(true);
    else goCode(code);
  }

  // ── 界面文字 ──────────────────────────────────────────────────────────────
  function renderCrumbs() {
    const trail = crumbsOf(site, state, campus.meta);
    const nav = $('crumbs');
    nav.innerHTML = trail.map((c, i) => `<button type="button" data-crumb="${i}"${i === trail.length - 1 ? ' aria-current="page"' : ''}>${esc(c.label)}</button>`).join('<i>›</i>');
    // 末级始终可见；字体晚到会改变宽度，加载完再对齐一次
    const toEnd = () => { nav.scrollLeft = nav.scrollWidth; };
    toEnd();
    requestAnimationFrame(toEnd);
    document.fonts?.ready.then(toEnd);
    $('nav-up').hidden = state.level === 'site';
  }
  $('crumbs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-crumb]');
    if (!b) return;
    const trail = crumbsOf(site, state, campus.meta);
    const i = Number(b.dataset.crumb);
    if (i === trail.length - 1) setDetail(!detailOpen);
    else go(trail[i].target);
  });

  function renderHud() {
    const c = snap.counts;
    const alarm = `<span class="${c.ALARM ? 'st alarm' : ''}">${c.ALARM} 告警</span> <span class="st warn">${c.WARN} 预警</span>`;
    $('hud').innerHTML = `<div class="hud-chip">
        <b>${site.name}</b>
        <span class="hud-facts"><span class="hud-scale">${site.buildings} 栋建筑 · ${site.devices.length} 台重点设备 · </span><span class="hud-points">${num(site.points / 10000)} 万信号点 · </span>${alarm}</span>
        <i class="sim">模拟数据</i>
      </div>
      ${!detailOpen && state.level !== 'site' && !imported ? '<button type="button" id="detail-open">查看详情</button>' : ''}`;
  }
  $('hud').addEventListener('click', (e) => { if (e.target.closest('#detail-open')) setDetail(true); });

  function renderPanel() {
    $('detail').hidden = !detailOpen;
    document.body.classList.toggle('detail-open', detailOpen);
    if (detailOpen) detail.render(state, snap, campus.meta);
  }

  function renderChrome() {
    document.body.dataset.level = state.level;
    renderCrumbs();
    renderPanel();
    renderHud();
    updateFree();
  }

  function setDetail(open) {
    detailOpen = open;
    renderChrome();
    renderLabels();
    rig.refit();
  }

  // ── 层级切换 ──────────────────────────────────────────────────────────────
  async function fade(on) {
    $('fade').classList.toggle('on', on);
    await wait(on ? 200 : 0);
  }

  function disposeInterior() {
    interior?.dispose();
    interior = null;
  }

  function limits() {
    if (interior) Object.assign(controls, { minDistance: 8, maxDistance: 900 });
    else Object.assign(controls, { minDistance: 90, maxDistance: 16000 });
  }

  async function go(target, { ms = 900, open, silent = false } = {}) {
    const token = ++navToken;
    const previous = state;
    state = target;
    if (measuring) setMeasure(false);
    removeImported(); // 导入场景里点总览/搜索：先回到园区模型
    // 嵌入框与横屏手机画面很矮：车间/产线先让出三维，详情由「查看详情」打开
    const compact = embed || shortScreen.matches;
    detailOpen = open ?? (target.level !== 'site' && !poster && (!compact || target.level === 'device' || target.level === 'building'));
    renderChrome();
    campus.highlight(target.level === 'building' ? target.building : -1);
    if (!silent) postTwin('select', { code: target.level === 'building' ? campus.meta[target.building].code : codeOf(site, target) });
    syncUrl();

    if (target.workshop) {
      if (interior?.code !== target.workshop) {
        labels.clear();
        // 先朝厂房推近，再淡入车间内部
        if (!interior && ms) {
          await rig.frame(around(...workshopArea(target.workshop)), { azimuth: campusAzimuth(), polar: 0.72, ms: 750 });
          if (token !== navToken) return;
        }
        if (ms) await fade(true);
        if (token !== navToken) return;
        disposeInterior();
        interior = createWorkshopInterior(site.workshops.find((w) => w.code === target.workshop));
        interior.update(snap);
        interior.setDay(dayMode);
        limits();
        interior.focus(target.line, target.device);
        renderLabels();
        updateFree();
        if (ms) {
          rig.frame(interior.box.clone().expandByScalar(28), { azimuth: portrait() ? Math.PI / 2 + 0.3 : 0.3, polar: 0.45, ms: 0 });
          fade(false);
          await frameState(ms);
        } else await frameState(0);
      } else {
        interior.focus(target.line, target.device);
        renderLabels();
        await frameState(ms);
      }
    } else {
      if (interior) {
        labels.clear();
        if (ms) await fade(true);
        if (token !== navToken) return;
        const left = previous.workshop;
        disposeInterior();
        limits();
        updateFree();
        if (ms && left) rig.frame(around(...workshopArea(left)), { azimuth: campusAzimuth(), polar: 0.72, ms: 0 });
      }
      renderLabels();
      fade(false);
      await frameState(ms);
    }
    if (token === navToken) $('fade').classList.remove('on');
  }

  function workshopArea(code) {
    const w = campus.workshopByCode.get(code);
    return [w.meta.x, w.meta.z, w.radius * 1.2, w.height];
  }

  function syncUrl() {
    const url = new URL(location.href);
    const code = state.level === 'building' ? campus.meta[state.building].code : codeOf(site, state);
    if (state.level === 'site') url.searchParams.delete('focus');
    else url.searchParams.set('focus', code);
    history.replaceState(null, '', url);
  }

  function up() {
    if (state.level === 'site') { if (detailOpen) setDetail(false); return; }
    go(parentOf(state));
  }
  $('nav-up').addEventListener('click', up);

  function reset() {
    if (imported) { removeImported(); go({ level: 'site' }); return; }
    frameState(700);
  }
  $('btn-reset').addEventListener('click', reset);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (closeTopModal()) return;
    if (!$('tools').hidden) { closeTools(); return; }
    up();
  });

  // ── 拾取 ──────────────────────────────────────────────────────────────────
  const raycaster = new THREE.Raycaster();
  setupPicking(canvas, (pointer) => {
    // 工具面板打开时，点画面只是收起面板
    if (!tools.hidden) { closeTools(); return; }
    if (measuring || imported) return;
    raycaster.setFromCamera(pointer, camera);
    if (interior) {
      const hit = interior.pick(raycaster);
      if (hit?.device) goCode(hit.device);
      else if (hit?.line) goCode(hit.line);
      return;
    }
    const hit = campus.pick(raycaster);
    if (hit?.workshop) go({ level: 'workshop', workshop: hit.workshop });
    else if (hit) go({ level: 'building', building: hit.building }, { ms: 700 });
  });

  // ── 工具面板 ──────────────────────────────────────────────────────────────
  const tools = $('tools');
  const toolsToggle = $('tools-toggle');
  function closeTools() {
    tools.hidden = true;
    toolsToggle.setAttribute('aria-expanded', 'false');
  }
  toolsToggle.addEventListener('click', () => {
    tools.hidden = !tools.hidden;
    toolsToggle.setAttribute('aria-expanded', String(!tools.hidden));
  });
  $('tools-close').addEventListener('click', closeTools);

  async function setMeasure(on) {
    if (on && interior) { showToast('请回到园区视角后测量距离'); return; }
    if (on && !measure) {
      const { createMeasurementTool } = await import('./three-utils/measurement.js');
      measure = createMeasurementTool({ container: app, camera, scene: campusScene, renderer });
    }
    measuring = on;
    measure?.setMode(on ? 'distance' : 'none');
    document.body.classList.toggle('measuring', on);
    tools.querySelector('[data-view="measure"]').setAttribute('aria-pressed', String(on));
    if (on) showToast('在地面上依次点两点即可测距');
    invalidate();
  }

  function setDay(on) {
    dayMode = on;
    campus.setDay(on);
    interior?.setDay(on);
    campusScene.userData.setSky(...SKY[on ? 'day' : 'night']);
    document.body.classList.toggle('day', on);
    tools.querySelector('[data-view="day"]').setAttribute('aria-pressed', String(on));
    invalidate();
  }

  tools.addEventListener('click', async (e) => {
    if (e.target.closest('[data-admin]')) closeTools(); // 弹窗打开后不把工具面板留在底下
    const view = e.target.closest('[data-view]')?.dataset.view;
    if (view === 'reset') { closeTools(); reset(); }
    if (view === 'top') { closeTools(); const box = interior ? interior.box : campus.box; rig.frame(box, { azimuth: interior && portrait() ? Math.PI / 2 : 0, polar: 0.02, ms: 700 }); }
    if (view === 'day') setDay(!dayMode);
    if (view === 'measure') { closeTools(); setMeasure(!measuring); }
    const layer = e.target.closest('[data-layer]');
    if (layer) {
      closeTools();
      if (state.level !== 'site') await go({ level: 'site' });
      layer.setAttribute('aria-pressed', String(layers.toggle(layer.dataset.layer)));
    }
  });
  $('open-map').addEventListener('click', async () => {
    closeTools();
    try {
      const { openSiteMap } = await import('./ui/map.js');
      openSiteMap({ current: siteCode, onEnter: switchSite });
    } catch {
      showToast('地图组件加载失败，请稍后再试');
    }
  });

  const loginButton = $('open-login');
  const user = getAuthUser();
  if (getAuthToken()) loginButton.textContent = `退出登录${user?.username ? `（${user.username}）` : ''}`;
  const showLogin = async () => (await import('./ui/login.js')).openLogin();
  loginButton.addEventListener('click', () => {
    closeTools();
    if (getAuthToken()) { logout(); location.reload(); }
    else showLogin();
  });
  if (params.get('login') === '1' && !getAuthToken()) showLogin();

  // ── 管理员：上传数据替换场景 ──────────────────────────────────────────────
  function showImportedScene(group, bbox) {
    removeImported();
    if (interior) { disposeInterior(); limits(); }
    state = { level: 'site' };
    const holder = new THREE.Group();
    const light = new THREE.DirectionalLight(0xffffff, 1.6);
    light.position.set(180, 260, 120);
    holder.add(new THREE.HemisphereLight(0xbfe6ee, 0x0c1a20, 1.35), light, group);
    campus.group.visible = false;
    campusScene.add(holder);
    imported = { holder, bbox };
    detailOpen = false;
    renderChrome();
    renderLabels();
    frameState(700);
  }
  function removeImported() {
    if (!imported) return;
    campusScene.remove(imported.holder);
    imported = null;
    campus.group.visible = true;
  }

  const adminHooks = {
    async applyAssetTree(text) {
      const { buildFromAssetTree } = await import('./levels/from-asset-tree.js');
      const built = buildFromAssetTree(text);
      if (!built) return null;
      const group = new THREE.Group();
      group.add(built.group, built.batched);
      showImportedScene(group, built.bbox);
      return built.counts;
    },
    applyCadImage(file) {
      if (!/\.(png|jpe?g|svg)$/i.test(file.name)) return false;
      const url = URL.createObjectURL(file);
      new THREE.TextureLoader().load(url, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.7 }));
        plane.rotation.x = -Math.PI / 2;
        const c = campus.box.getCenter(new THREE.Vector3());
        plane.position.set(c.x, 2.5, c.z);
        campus.group.add(plane);
        URL.revokeObjectURL(url);
        invalidate();
      });
      return true;
    },
    slots() {
      const map = new Map(campus.meta.map((m) => [m.code, buildingLabel(m)]));
      site.workshops.forEach((w) => map.set(w.code, w.name));
      site.lines.forEach((l) => map.set(l.code, l.name));
      site.devices.forEach((d) => map.set(d.code, d.name));
      return map;
    },
    focus: (code) => goCode(code),
  };
  if (isAdmin() && !embed) {
    // 刚登录：直接展开工具面板，"系统管理"就在里面
    try {
      if (sessionStorage.getItem('dt_open_tools')) { sessionStorage.removeItem('dt_open_tools'); toolsToggle.click(); }
    } catch { /* 隐私模式下忽略 */ }
    import('./ui/admin.js').then(({ initAdmin }) => initAdmin({ section: $('tools-admin'), site, hooks: adminHooks })).catch(() => showToast('管理工具加载失败'));
  }

  // ── 响应式 ────────────────────────────────────────────────────────────────
  function placeOverview() {
    if (narrow.matches) $('tools-overview').appendChild($('overview'));
    else app.appendChild($('overview'));
  }
  placeOverview();
  narrow.addEventListener('change', () => { placeOverview(); closeTools(); resize(true); });

  // ── 实时数据 ──────────────────────────────────────────────────────────────
  live.subscribe((next) => {
    snap = next;
    if (!poster) campus.update(snap);
    interior?.update(snap);
    layers.update(snap);
    dock.update(snap);
    overview.update(snap);
    renderHud();
    if (detailOpen) detail.render(state, snap, campus.meta);
    renderLabels();
  });

  renderChrome();
  let observed = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(observed);
    observed = requestAnimationFrame(() => resize(true));
  }).observe(app);
  resize(false);

  // 直达链接：focus= 直接落到对应层级
  const focus = targetOfCode(site, params.get('focus'), campus.meta);
  await go(focus || { level: 'site' }, { ms: 0, silent: true });

  // ── 主循环：有变化才渲染 ──────────────────────────────────────────────────
  const compass = document.createElement('div');
  compass.className = 'compass';
  compass.title = '指北针';
  compass.innerHTML = '<i>N</i>';
  app.appendChild(compass);
  const north = new THREE.Vector3();
  let drawCalls = 0;
  let animatedAt = performance.now();

  // 动画默认 30 帧；上一帧画得很慢(低端机/软件渲染)时自动降频，保住点击响应
  let gap = 33;
  let tickAt = 0;
  let drew = false;
  function render(now) {
    if (drew) gap = now - tickAt > 90 ? Math.min(1500, (now - tickAt) * 4) : 33;
    tickAt = now;
    drew = false;
    const animate = (interior || layers.active) && now - animatedAt >= gap && !document.querySelector('.modal');
    if (animate) {
      interior?.animate(Math.min(0.1, (now - animatedAt) / 1000), now);
      animatedAt = now;
    }
    const moved = rig.update(now);
    if (!moved && !animate && frames <= 0) return;
    frames -= 1;
    drew = true;
    const distance = camera.position.distanceTo(controls.target);
    camera.near = interior ? 1 : Math.max(2, distance / 60);
    camera.far = interior ? 4000 : distance * 8 + 40000;
    camera.updateProjectionMatrix();
    if (!interior && campusScene.fog) {
      campusScene.fog.near = distance * 1.15;
      campusScene.fog.far = distance * 3.4 + 1200;
    }
    renderer.render(interior ? interior.scene : campusScene, camera);
    drawCalls = renderer.info.render.drawCalls; // 动画循环每帧重置计数，需在绘制后立刻取
    labels.update(camera, rig.size, rig.free);
    measure?.updateLabels();
    north.set(0, 0, -1).transformDirection(camera.matrixWorldInverse);
    compass.style.transform = `rotate(${Math.atan2(north.x, north.y)}rad)`;
  }
  const loop = () => renderer.setAnimationLoop(document.hidden ? null : render);
  document.addEventListener('visibilitychange', () => { invalidate(); loop(); });
  render(performance.now());
  loop();
  live.start();

  // 首个真实画面呈现后再通知就绪
  await nextFrame();
  await nextFrame();
  document.documentElement.dataset.ready = '1';
  progress('frame', 1);
  postTwin('ready');
  postTwin('select', { code: state.level === 'building' ? campus.meta[state.building].code : codeOf(site, state) });

  if (params.get('cad') === '1') {
    try {
      const { createAssetTwinEngine } = await import('./twin/AssetTwinEngine.js');
      const engine = createAssetTwinEngine({ scene: new THREE.Group(), renderer });
      engine.setCamera(camera);
      const built = await engine.build();
      if (built.bbox) showImportedScene(built.group, built.bbox);
    } catch (err) {
      console.warn('[cad] 静态底图不可用:', err?.message || err);
      showToast('CAD 底图不可用');
    }
  }

  // ?debug=1 供自动化验收读取屏幕坐标(只读)
  if (params.get('debug') === '1') {
    window.__cockpit = {
      state: () => ({ ...state, detailOpen, interior: interior?.code || null, busy: rig.busy }),
      screenOf(code) {
        let p = null;
        if (interior) p = interior.devicePoint(code);
        else if (campus.workshopByCode.has(code)) { const w = campus.workshopByCode.get(code); p = new THREE.Vector3(w.meta.x, w.height, w.meta.z); }
        else { const m = campus.meta.find((x) => x.code === code); if (m) p = new THREE.Vector3(m.x, m.height * 2.2, m.z); }
        if (!p) return null;
        p.project(camera);
        return { x: ((p.x + 1) / 2) * rig.size.w, y: ((1 - p.y) / 2) * rig.size.h };
      },
      free: () => rig.free,
      ordinary: () => campus.meta.filter((m) => !campus.isWorkshopBuilding(m)).map((m) => m.code),
      drawCalls: () => drawCalls,
    };
  }
}
