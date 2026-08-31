import './ui/layout.css';
import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';

import { createRenderer } from './core/renderer.js';
import { createScene, createControls } from './core/scene.js';
import { initLayout } from './ui/layout.js';
import { buildLevel1Env, fitCameraToBox } from './levels/level1-env.js';
import { buildLevel4Assets } from './levels/level4-assets.js';
import { createViewPresetManager, getDefaultPresets } from './three-utils/view-presets.js';
import { createClippingManager } from './three-utils/clipping.js';
import { createExplodeController } from './three-utils/explode.js';
import { createAnnotationManager } from './three-utils/annotations.js';
import { createMeasurementTool } from './three-utils/measurement.js';
import { createXrayController } from './three-utils/xray.js';
import { createDayNightController } from './three-utils/day-night.js';
import { createCockpitDock } from './ui/cockpit-dock.js';
import { createPointTagManager } from './three-utils/point-tags.js';
import { createAlarmFlasher } from './three-utils/alarm-flash.js';
import { fetchViewPresets, saveAnnotation, fetchAnnotations, fetchInspectionRoutes } from './data/data-client.js';
import { setupPicking } from './interaction/picking.js';
import { createXrayMaterial } from './materials/xrayMaterial.js';
import { FactoryCoreSchema } from './data/schema.js';
import { initUploadEntry } from './ui/upload.js';
import { createDataClient, fetchAssets, saveAssetSlotBinding, saveSupplierPackage, fetchSupplierPackages, updateSupplierPackageStatus, fetchModelVersions, fetchReadiness, uploadModelFile, apiBase, fetchObjectStatus } from './data/data-client.js';
import { getAuthUser, login, register, logout } from './data/auth-client.js';
import { buildFromAssetTree } from './levels/from-asset-tree.js';
import { getSiteRuntime, initOverview } from './ui/overview.js';
import { createTopicLayerController } from './ui/topic-layer-controller.js';
import { showToast } from './ui/toast.js';
window.__showToast = showToast;
import { createObjectStatusPanel } from './ui/object-status-panel.js';
import { createAlarmPanel } from './ui/alarm-panel.js';
import { initMap, openMapAt, searchSiteCandidates } from './ui/map.js';
import { showPlatformModal } from './ui/modal.js';
import { FactoryCoreSchema as Schema } from './data/schema.js';
import { DEMO_SITE_DIRECTORY, getSiteScene, getCampusSource } from './data/site-scenes.js';
import { initPlatformShell } from './platform/platform-shell.js';

// ── 登录/注册门禁（强制登录）──
(function initAuthGate() {
  const gate = document.getElementById('auth-gate');
  if (!gate) return;
  // 提前隐藏门禁，避免已登录用户刷新时闪烁（原内联脚本逻辑，生产 CSP 禁止内联）
  if (localStorage.getItem('dt_auth_token')) gate.hidden = true;
  // 游客演示模式：公开展示页无后端，一键以只读演示身份进入（接口失败自动回落 Mock 数据）
  document.getElementById('auth-demo-entry')?.addEventListener('click', () => {
    try {
      localStorage.setItem('dt_auth_token', 'demo-guest');
      localStorage.setItem('dt_auth_user', JSON.stringify({ username: 'guest', displayName: '演示访客', role: 'DEMO' }));
    } catch { /* ignore */ }
    location.reload();
  });
  const status = document.getElementById('auth-status');
  const tabs = gate.querySelectorAll('[data-auth-mode]');
  const switchTab = (mode) => {
    tabs.forEach((t) => t.classList.toggle('active', t.dataset.authMode === mode));
    const loginForm = document.getElementById('auth-form-login');
    const regForm = document.getElementById('auth-form-register');
    if (loginForm) loginForm.hidden = mode !== 'login';
    if (regForm) regForm.hidden = mode !== 'register';
  };
  tabs.forEach((tab) => tab.addEventListener('click', () => switchTab(tab.dataset.authMode)));
  document.getElementById('auth-login-submit')?.addEventListener('click', async () => {
    const username = document.getElementById('auth-login-user')?.value.trim();
    const password = document.getElementById('auth-login-pass')?.value || '';
    if (!username || !password) { if (status) status.textContent = '请输入用户名和密码。'; return; }
    try {
      await login(apiBase(), username, password);
      location.reload();
    } catch (err) {
      if (status) status.textContent = `登录失败：${err.message}`;
    }
  });
  document.getElementById('auth-reg-submit')?.addEventListener('click', async () => {
    const username = document.getElementById('auth-reg-user')?.value.trim();
    const password = document.getElementById('auth-reg-pass')?.value || '';
    const displayName = document.getElementById('auth-reg-name')?.value.trim();
    if (!username || password.length < 8) { if (status) status.textContent = '用户名必填，密码至少 8 位。'; return; }
    try {
      await register(apiBase(), { username, password, displayName });
      if (status) status.textContent = '注册成功，请登录。';
      const userInput = document.getElementById('auth-login-user');
      if (userInput) userInput.value = username;
      switchTab('login');
    } catch (err) {
      if (status) status.textContent = `注册失败：${err.message}`;
    }
  });
})();

const canvas = document.getElementById('gfx');
const stageEl = document.getElementById('stage');

// ?webgl=1 强制回退到 WebGL2 (验证回退路径)
const forceWebGL = new URLSearchParams(location.search).has('webgl');

// ── [TWIN-FUSION] 绝对防御级 Mock 拦截器：边缘卡片(天气/人员/安全/告警/第三方telemetry)
//    请求失败(404/5xx/网络)时，统一回 200 合法伪造 JSON，物理清零 Unexpected token 报错。
//    策略 real-first：正常后端接口照常透传真实数据；只有"会失败"的才用 Mock 兜底，不破坏真数据。
(function installWildcardMock() {
  const orig = window.fetch?.bind(window) || fetch.bind(self);
  const MOCK = {
    weather: { status: 'ok', temp: 24, humidity: 62, wind: 3.2, condition: '晴', icon: 'sun', items: [] },
    personnel: { status: 'ok', onDuty: 42, total: 128, departments: [{ name: '生产', count: 18 }, { name: '设备', count: 12 }], items: [] },
    safety: { status: 'ok', level: 'normal', openEvents: 0, items: [] },
    alarm: { status: 'ok', total: 0, level: 'normal', items: [] },
    kpi: { status: 'ok', value: 0, unit: '', total: 0, items: [], series: [{ t: Date.now(), v: 0 }] },
  };
  const isTelemetry = (u) => /\/api\/v1\//.test(u) || /\/(weather|personnel|staff|employee|safety|event|alarm|telemetry|metrics|kpi|energy)/.test(u);
  const shapeFor = (u) => {
    const s = (u || '').toLowerCase();
    if (s.includes('weather')) return MOCK.weather;
    if (s.includes('person') || s.includes('staff') || s.includes('employee')) return MOCK.personnel;
    if (s.includes('safety') || s.includes('event')) return MOCK.safety;
    if (s.includes('alarm')) return MOCK.alarm;
    return MOCK.kpi;
  };
  // 命中假数据时挂出可见角标 + 打 _demoFallback 标记，杜绝「真假数据不可辨」。
  let demoBadge = null;
  function flagDemo() {
    if (!demoBadge) {
      demoBadge = document.createElement('div');
      demoBadge.textContent = '演示数据 · DEMO';
      demoBadge.setAttribute('style', 'position:fixed;top:8px;right:8px;z-index:99999;background:#b45309;color:#fff;font:600 12px/1.4 system-ui,sans-serif;padding:4px 10px;border-radius:6px;box-shadow:0 2px 8px rgba(0,0,0,.35);pointer-events:none;letter-spacing:.3px');
      (document.body || document.documentElement).appendChild(demoBadge);
    }
    demoBadge.style.display = 'block';
  }
  const mockResp = (u) => { flagDemo(); return new Response(JSON.stringify({ ...shapeFor(u), _demoFallback: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    try {
      const res = await orig(input, init);
      if (isTelemetry(url) && !res.ok) return mockResp(url);
      return res;
    } catch (e) {
      if (isTelemetry(url)) return mockResp(url);
      throw e;
    }
  };
})();

const { renderer, backend } = await createRenderer(canvas, { forceWebGL });
document.getElementById('renderer-backend').textContent = `renderer: ${backend}`;


const { scene, camera } = createScene();
const controls = createControls(camera, renderer.domElement);

// ── Stage 2 · Level 1 园区白模 (footprint+height 拉伸 + clay NodeMaterial) ───
let campusGrid = new THREE.GridHelper(600, 60, 0x2a5f66, 0x163238);
scene.add(campusGrid);
let activeSite = DEMO_SITE_DIRECTORY[0];
let activeScene = getSiteScene(activeSite);
const level1 = await buildLevel1Env(getCampusSource(activeScene));
let currentBbox = level1.bbox;
scene.add(level1.group);
fitCameraToBox(camera, controls, level1.bbox);
tuneSceneForExtent(level1.bbox);

// ── 真实园区可达数公里级：网格/阴影相机/缩放上限按园区尺度自适应（雾程由 day-night 控制器统一管理） ─────────
function tuneSceneForExtent(box) {
  const size = box.getSize(new THREE.Vector3());
  const r = Math.max(300, Math.max(size.x, size.z) * 0.75);
  controls.maxDistance = r * 5;
  const key = scene.children.find((o) => o.isDirectionalLight && o.castShadow);
  if (key) {
    const s = r * 1.1;
    Object.assign(key.shadow.camera, { left: -s, right: s, top: s, bottom: -s, far: s * 6 + 500 });
    key.shadow.camera.updateProjectionMatrix();
  }
  scene.remove(campusGrid);
  campusGrid?.dispose?.();
  campusGrid = new THREE.GridHelper(r * 4, 48, 0x2a5f66, 0x163238);
  scene.add(campusGrid);
  const ground = scene.getObjectByName('ground');
  if (ground) ground.scale.setScalar(Math.max(1, (r * 6) / 4000));
}

// ── Stage 3 · Level 4 海量设备 (BatchedMesh) 铺在园区地面 ────────────────────
// 接入点总量可达 30 万级；三维可视化按上限抽稀渲染（LOD 口径），HUD/台账显示真实总量
const LEVEL4_RENDER_CAP = 4000;
const _size = level1.bbox.getSize(new THREE.Vector3());
const _center = level1.bbox.getCenter(new THREE.Vector3());
const level4 = buildLevel4Assets({
  count: Math.min(activeScene.deviceCount || 1200, LEVEL4_RENDER_CAP),
  center: [_center.x, _center.z],
  extent: Math.max(_size.x, _size.z) * 0.62,
});
scene.add(level4.mesh);

// 当前场景环境(可被上传的资产树替换)；拾取与图层都读这里
let env = { group: level1.group, buildings: level1.buildings, batched: level4.mesh };
let cadPlane = null;

// ── [TWIN-FUSION] 静态优先：?cad=1 且存在 /models/asset_tree_core.json → CAD 引擎接管 env
// env 是 let 且各闭包(topicLayers/picking)惰性读取 → 此处替换会传播到全应用。
let twinEngine = null;
const _cadOn = new URLSearchParams(location.search).has('cad');
let _cadManifest = false;
if (_cadOn) {
  try { _cadManifest = (await fetch('/models/asset_tree_core.json', { method: 'HEAD' })).ok; } catch (_) {}
}
if (_cadOn && _cadManifest) {
  try {
    const { createAssetTwinEngine } = await import('./twin/AssetTwinEngine.js');
    twinEngine = createAssetTwinEngine({ scene, renderer });
    twinEngine.setCamera(camera); // LOD：把相机引用交给引擎做距离门控加载
    const _cadEnv = await twinEngine.build();
    scene.remove(env.group);
    if (env.batched) scene.remove(env.batched);
    env = { group: _cadEnv.group, buildings: _cadEnv.buildings, batched: _cadEnv.batched, _cad: true };
    if (_cadEnv.bbox) { currentBbox = _cadEnv.bbox; fitCameraToBox(camera, controls, _cadEnv.bbox); }
    registerSceneAssetSlots();
    console.info('[twin] CAD 静态底图已接管 env:', _cadEnv.counts);
  } catch (e) {
    console.error('[twin] CAD 接管失败，回退合成场景:', e);
    twinEngine = null;
  }
}

function registerSceneAssetSlots() {
  FactoryCoreSchema.assetSlots.clear();
  (env.buildings || []).forEach((mesh) => {
    if (mesh.userData?.kind === 'building-batched') {
      // 合并白模：逐栋元数据展开为槽位，object 指向合并 mesh + buildingIndex 定位
      mesh.userData.meta.forEach((m, i) => {
        if (m.assetCode) FactoryCoreSchema.assetSlots.set(m.assetCode, { kind: 'building', object: mesh, buildingIndex: i, center: m.center, height: m.height, radius: m.radius, name: m.name || m.assetCode });
      });
      return;
    }
    const code = mesh.userData?.assetCode;
    if (code) FactoryCoreSchema.assetSlots.set(code, { kind: 'building', object: mesh, name: mesh.userData.name || code });
  });
  FactoryCoreSchema.instanceMap.forEach((meta, instanceId) => {
    if (meta.deviceId) FactoryCoreSchema.assetSlots.set(meta.deviceId, { kind: 'device', instanceId, batched: env.batched, name: meta.deviceId, type: meta.type });
  });
}
registerSceneAssetSlots();

async function refreshPersistedSlotBindings() {
  try {
    const { items = [] } = await fetchAssets(3000);
    items.forEach((asset) => {
      if (!asset.asset_code || FactoryCoreSchema.assetSlots.has(asset.asset_code)) return;
      const slotRef = asset.parameters?.slotBinding?.slotRef || asset.model_ref;
      const slot = slotRef ? FactoryCoreSchema.assetSlots.get(slotRef) : null;
      if (slot) FactoryCoreSchema.assetSlots.set(asset.asset_code, { ...slot, aliasOf: slotRef, name: asset.name || asset.asset_code });
    });
  } catch {
    // Persisted bindings are optional; local demo scenes remain usable without DB.
  }
}
refreshPersistedSlotBindings();

// ── Stage 5 · 画布外标签面板 (选中驱动) ─────────────────────────────────────
const selectedCard = document.getElementById('selected-card');
let overview = null;
let topicLayers = null;
let objectStatusPanel = null;

function updateSiteHud(site, siteScene, buildingCount, deviceCount) {
  const runtime = getSiteRuntime(site);
  const code = site?.siteCode || site?.site_code || siteScene.sceneKey || '--';
  const region = site?.region || '未分区';
  const nameEl = document.getElementById('site-hud-name');
  const metaEl = document.getElementById('site-hud-meta');
  const countsEl = document.getElementById('site-hud-counts');
  if (nameEl) nameEl.textContent = site?.name || siteScene.title;
  if (metaEl) metaEl.textContent = `${code} · ${region} · L1 园区鸟瞰`;
  if (countsEl) countsEl.textContent = `单体 ${buildingCount} · 设备 ${Number(deviceCount || 0).toLocaleString()} · ${runtime.stateText}`;
}

// 资产树上传 → 自动生成白模建筑 + 设备方盒 (真实数据驱动场景)
updateSiteHud(activeSite, activeScene, level1.buildingCount, activeScene.deviceCount || level4.count);

function disposeObject(root) {
  root?.traverse?.((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material?.dispose) o.material.dispose();
  });
}

async function loadSiteScene(site) {
  activeSite = site || DEMO_SITE_DIRECTORY[0];
  activeScene = getSiteScene(activeSite);
  if (xrayActive) toggleBuildingXray(xrayActive.mesh);
  scene.remove(env.group);
  if (env.batched) scene.remove(env.batched);
  disposeObject(env.group);
  disposeObject(env.batched);

  const built = await buildLevel1Env(getCampusSource(activeScene));
  scene.add(built.group);
  const size = built.bbox.getSize(new THREE.Vector3());
  const center = built.bbox.getCenter(new THREE.Vector3());
  const assets = buildLevel4Assets({
    count: Math.min(activeScene.deviceCount || 300, LEVEL4_RENDER_CAP),
    center: [center.x, center.z],
    extent: Math.max(size.x, size.z) * 0.62,
  });
  scene.add(assets.mesh);
  env = { group: built.group, buildings: built.buildings, batched: assets.mesh };
  registerSceneAssetSlots();
  refreshPersistedSlotBindings();
  currentBbox = built.bbox;
  fitCameraToBox(camera, controls, built.bbox);
  tuneSceneForExtent(built.bbox);
  selectedCard && (selectedCard.innerHTML = `<strong>${activeScene.title}</strong><br><span>${activeScene.description}</span><br><span>基地: ${activeSite.siteCode || activeSite.site_code || '--'} · 单体: ${built.buildingCount} · 接入点: ${Number(activeScene.deviceCount || assets.count).toLocaleString()}</span>`);
  overview?.setActiveSite(activeSite);
  platformShell?.refresh();
  objectStatusPanel?.setSelection(null);
  updateSiteHud(activeSite, activeScene, built.buildingCount, activeScene.deviceCount || assets.count);
  topicLayers?.rebuild();
  cockpitDock?.rebuild(); // 驾驶舱数值基线随站点切换（苏州制造体量 ↔ 德国化工体量）
  return { built, assets };
}

function applyAssetTree(text) {
  const built = buildFromAssetTree(text);
  if (!built) return null;
  scene.remove(env.group);
  if (env.batched) scene.remove(env.batched);
  disposeObject(env.group);
  disposeObject(env.batched);
  scene.add(built.group);
  scene.add(built.batched);
  env = { group: built.group, buildings: built.buildings, batched: built.batched };
  registerSceneAssetSlots();
  refreshPersistedSlotBindings();
  currentBbox = built.bbox;
  fitCameraToBox(camera, controls, built.bbox);
  tuneSceneForExtent(built.bbox);
  selectedCard && (selectedCard.innerHTML = '<span>未选中对象</span>');
  objectStatusPanel?.setSelection(null);
  return built.counts;
}

// CAD 平面图(图片) → 地面底图参照
function applyCadImage(file) {
  if (!/\.(png|jpe?g|svg)$/i.test(file.name)) return false;
  const url = URL.createObjectURL(file);
  new THREE.TextureLoader().load(url, (tex) => {
    if (cadPlane) scene.remove(cadPlane);
    cadPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.65 }),
    );
    cadPlane.rotation.x = -Math.PI / 2;
    cadPlane.position.y = 0.05;
    scene.add(cadPlane);
    URL.revokeObjectURL(url);
  });
  return true;
}

// 模型上传入口 (确认按钮 + 回调)
initUploadEntry({
  onAssetTree: applyAssetTree,
  onCadImage: applyCadImage,
  onModel: async (file, assetCode) => uploadModelFile(file, {
    siteCode: activeSite?.siteCode || activeSite?.site_code || 'SITE-EAST-01',
    assetCode,
    modelType: 'runtime-model',
    vendorName: 'local-upload',
    versionNote: 'uploaded from frontend model modal',
  }),
});

// 实时数据走后端 WebSocket (不直连 EMQX)；命中当前选中设备时刷新面板
const telemetryClient = createDataClient({
  onTelemetry: (deviceId, data) => {
    objectStatusPanel?.applyTelemetry(deviceId, data);
    // [TWIN-FUSION] 写入 3D 对象 userData.live_data + 越阈值/ALARM 触发告警可视化
    twinEngine?.updateSensorStreams(deviceId, data);
  },
});

let wsSubscribedAsset = null;
function updateTelemetrySubscription(assetCode) {
  if (!telemetryClient) return;
  if (wsSubscribedAsset && wsSubscribedAsset !== assetCode) {
    telemetryClient.unsubscribe([wsSubscribedAsset]);
    wsSubscribedAsset = null;
  }
  if (assetCode && assetCode !== wsSubscribedAsset) {
    telemetryClient.subscribe([assetCode]);
    wsSubscribedAsset = assetCode;
  }
}

// ── Stage 4 · 厂房 X-Ray 切换 (TSL) + lazy-fetch / dispose ──────────────────
let xrayActive = null; // { mesh, clay, xray }
function toggleBuildingXray(mesh) {
  if (xrayActive && xrayActive.mesh === mesh) {
    // 还原 + dispose 内部几何 (lazy-dispose)
    mesh.material = xrayActive.clay;
    xrayActive.xray.dispose();
    if (xrayActive.inner) { scene.remove(xrayActive.inner); xrayActive.inner.geometry.dispose(); }
    xrayActive = null;
    return;
  }
  if (xrayActive) toggleBuildingXray(xrayActive.mesh); // 先还原上一个
  const clay = mesh.material;
  const xray = createXrayMaterial(0x63e3eb);
  mesh.material = xray;
  // lazy-fetch 内部结构 (此处用占位几何模拟异步加载，离场时 dispose)
  const inner = new THREE.Mesh(
    new THREE.BoxGeometry(2, 6, 2),
    new THREE.MeshBasicMaterial({ color: 0xf2c66d, transparent: true, opacity: 0.85 }),
  );
  mesh.getWorldPosition(inner.position);
  scene.add(inner);
  xrayActive = { mesh, clay, xray, inner };
}

// ── 选中聚焦：其余建筑置灰、设备地毯淡化，凸显选定对象 ─────────────────────
const dimMat = new MeshStandardNodeMaterial();
dimMat.color.setHex(0x2a2e35); dimMat.roughness = 0.96; dimMat.transparent = true; dimMat.opacity = 0.4;
function dimAllBuildingsExcept(except, fadeCarpet) {
  for (const b of env.buildings) { if (b === except) continue; if (!b.userData._orig) b.userData._orig = b.material; b.material = dimMat; }
  if (env.batched && env.batched.material) { env.batched.material.transparent = true; env.batched.material.opacity = fadeCarpet ? 0.16 : 1; }
}
function clearFocus() {
  for (const b of env.buildings) { if (b.userData._orig) { b.material = b.userData._orig; b.userData._orig = null; } }
  if (env.batched && env.batched.material) env.batched.material.opacity = 1;
  clearBuildingHighlight();
}

// ── 合并白模逐栋高亮：按建筑索引重建轮廓拉伸高亮罩（半透明描边效果） ──────────
let buildingHighlight = null;
function clearBuildingHighlight() {
  if (buildingHighlight) {
    scene.remove(buildingHighlight);
    buildingHighlight.geometry.dispose();
    buildingHighlight.material.dispose();
    buildingHighlight = null;
  }
}
function showBuildingHighlight(index, batchedMesh) {
  clearBuildingHighlight();
  const m = batchedMesh?.userData?.meta?.[index];
  if (!m?.footprint?.length) return;
  const shape = new THREE.Shape();
  m.footprint.forEach(([x, z], i) => { if (i === 0) shape.moveTo(x, z); else shape.lineTo(x, z); });
  const geo = new THREE.ExtrudeGeometry(shape, { depth: m.height + 0.6, bevelEnabled: false, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  buildingHighlight = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x63e3eb, transparent: true, opacity: 0.4, depthWrite: false }));
  buildingHighlight.renderOrder = 2;
  scene.add(buildingHighlight);
}

// ── 相机 45°斜俯视飞向目标 (补间动画) ───────────────────────────────────────
let camTween = null;
function flyTo(targetVec, dist) {
  const dir = new THREE.Vector3(1, 1.25, 1).normalize();
  // 全景 fit 会把 near 抬得很远，近距聚焦时必须回收，否则近景被裁剪
  camera.near = Math.max(0.5, dist / 40);
  camera.far = Math.max(camera.far, dist * 60);
  camera.updateProjectionMatrix();
  camTween = { fromP: camera.position.clone(), toP: targetVec.clone().add(dir.multiplyScalar(dist)), fromT: controls.target.clone(), toT: targetVec.clone(), t: 0 };
}
function buildingDist(mesh) {
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  const s = new THREE.Vector3(); mesh.geometry.boundingBox.getSize(s);
  return Math.max(s.x, s.y, s.z) * 2.4;
}
function flyToInstance(instanceId) {
  const m = new THREE.Matrix4(); env.batched.getMatrixAt(instanceId, m);
  flyTo(new THREE.Vector3().setFromMatrixPosition(m), 30);
}

function topicSegmentCard(sel) {
  const s = sel.segment || {};
  const medium = sel.type === 'THERMAL' ? '热水/蒸汽管网' : '电能干线';
  const role = s.role || s.semanticRole || 'segment';
  const assetCode = s.assetCode || s.segmentCode || sel.deviceId || '--';
  const props = s.properties && Object.keys(s.properties).length
    ? Object.entries(s.properties).slice(0, 6).map(([k, v]) => `<br><span>${k}: ${v}</span>`).join('')
    : '';
  return `<strong>${sel.name || '专题分段'}</strong><br>`
    + `<span>资产: ${assetCode} · ${medium}</span><br>`
    + `<span>语义: ${role} · 类型: ${s.assetType || sel.type || 'segment'}</span><br>`
    + `<span>上游: ${s.fromAssetCode || '--'} → 下游: ${s.toAssetCode || '--'}</span><br>`
    + `<span>流向: ${s.flowDirection || '正向'} · 相位/供回: ${s.phase || '--'}</span>${props}`;
}

// ── 统一选中处理：层级切换交给 LevelManager，UI 刷新在此 ─────────────────────
function updateSelectionUI(sel) {
  clearFocus();
  if (xrayActive) toggleBuildingXray(xrayActive.mesh);
  if (!sel) { topicLayers?.selectSegment(null); selectedCard && (selectedCard.innerHTML = '<span>未选中对象</span>'); objectStatusPanel?.setSelection(null); updateTelemetrySubscription(null); return; }
  if (sel.kind !== 'topic-segment') topicLayers?.selectSegment(null);
  if (sel.kind === 'topic-segment') {
    topicLayers?.selectSegment(sel.object);
    selectedCard && (selectedCard.innerHTML = topicSegmentCard(sel));
    objectStatusPanel?.setSelection(sel);
    updateTelemetrySubscription(null);
    return;
  }
  selectedCard && (selectedCard.innerHTML = `<strong>${sel.name}</strong><br><span>ID: ${sel.deviceId || '--'} · ${sel.type || sel.kind}</span>`);
  objectStatusPanel?.setSelection(sel);
  updateTelemetrySubscription(sel.deviceId || null);
  if (sel.kind === 'building' && sel.object) {
    if (sel.object.userData?.kind === 'building-batched') {
      // 合并白模：高亮罩 + 飞向该栋（不做下钻）；距离按平面半径，大厂房也能完整入镜
      showBuildingHighlight(sel.buildingIndex, sel.object);
      dimAllBuildingsExcept(null, true);
      if (sel.center) flyTo(sel.center, Math.max((sel.radius || 30) * 2.6, 50));
    } else {
      dimAllBuildingsExcept(sel.object, true);
      toggleBuildingXray(sel.object);
      flyTo(sel.object.position.clone(), buildingDist(sel.object));
    }
  } else if (sel.kind === 'device') {
    dimAllBuildingsExcept(null, false);
    if (sel.instanceId != null) flyToInstance(sel.instanceId);
  }
}
function handlePick(sel) {
  // 单层级展示（下钻已取消）：全部选中事件直接走 UI 刷新
  updateSelectionUI(sel);
}
setupPicking({ renderer, camera, getTargets: () => ({ batched: env.batched, buildings: env.buildings, topicLines: topicLayers?.getPickTargets() || [] }), onPick: handlePick });

// ── 左下角搜索：园区/车间/产线/设备 → 定位并 45°俯视 ────────────────────────
const sInput = document.getElementById('search-input');
const sRes = document.getElementById('search-results');
function searchIndex() {
  const items = [];
  for (const b of env.buildings || []) {
    if (b.userData?.kind === 'building-batched') {
      b.userData.meta.forEach((m, i) => items.push({ label: m.name || m.assetCode, id: m.assetCode, kind: '建筑/车间', object: b, buildingIndex: i, center: m.center, height: m.height, radius: m.radius }));
    } else {
      items.push({ label: b.userData.name || b.userData.assetCode, id: b.userData.assetCode, kind: '建筑/车间', object: b });
    }
  }
  Schema.instanceMap.forEach((meta, instId) => items.push({ label: meta.deviceId, id: meta.deviceId, kind: '设备', instanceId: instId, type: meta.type }));
  return items;
}

function focusAssetByCode(assetCode) {
  const slot = FactoryCoreSchema.assetSlots.get(assetCode);
  if (slot?.kind === 'building' && slot.object) {
    handlePick({ kind: 'building', name: slot.name || assetCode, deviceId: assetCode, object: slot.object, buildingIndex: slot.buildingIndex, center: slot.center, height: slot.height, radius: slot.radius });
    return;
  }
  if (slot?.kind === 'device') {
    handlePick({ kind: 'device', name: slot.name || assetCode, deviceId: assetCode, type: slot.type, instanceId: slot.instanceId });
    return;
  }
  const hit = searchIndex().find((it) => it.id === assetCode || it.label === assetCode);
  if (!hit) {
    selectedCard && (selectedCard.innerHTML = `<strong>${assetCode}</strong><br><span>该子设备已在站房台账中，但当前三维场景尚未绑定对应模型槽位</span><br><span>当前槽位数: ${FactoryCoreSchema.assetSlots.size}</span>`);
    return;
  }
  if (hit.object) handlePick({ kind: 'building', name: hit.label, deviceId: hit.id, object: hit.object });
  else handlePick({ kind: 'device', name: hit.label, deviceId: hit.id, type: hit.type, instanceId: hit.instanceId });
}

async function openSlotReview() {
  const modal = document.getElementById('slot-review-modal');
  const summary = document.getElementById('slot-review-summary');
  const list = document.getElementById('slot-review-list');
  if (!modal || !summary || !list) return;
  modal.hidden = false;
  summary.textContent = '正在读取资产台账...';
  list.innerHTML = '';
  try {
    await refreshPersistedSlotBindings();
    const { items = [] } = await fetchAssets(3000);
    const rows = items
      .filter((a) => a.asset_code && a.asset_code !== 'UNASSIGNED')
      .map((a) => ({ ...a, bound: FactoryCoreSchema.assetSlots.has(a.asset_code) }));
    const unbound = rows.filter((a) => !a.bound);
    summary.textContent = `资产 ${rows.length} 个 · 已绑定 ${rows.length - unbound.length} 个 · 未绑定 ${unbound.length} 个 · 当前槽位 ${FactoryCoreSchema.assetSlots.size} 个`;
    const visible = [...unbound, ...rows.filter((a) => a.bound)].slice(0, 120);
    list.innerHTML = slotOptionsHtml() + visible.map(slotReviewRowHtml).join('');
    list.querySelectorAll('[data-bind-slot]').forEach((btn) => {
      btn.onclick = async () => {
        const row = btn.closest('.slot-review-row');
        const code = btn.dataset.bindSlot;
        const input = row?.querySelector('input');
        const slotRef = input?.value.trim();
        if (!slotRef) { input?.focus(); return; }
        btn.textContent = '保存中';
        try {
          await saveAssetSlotBinding(code, slotRef);
          await refreshPersistedSlotBindings();
          await openSlotReview();
        } catch (err) {
          btn.textContent = '失败';
          summary.textContent = `保存失败：${err.message}`;
        }
      };
    });
    list.querySelectorAll('[data-preview-slot]').forEach((btn) => {
      btn.onclick = () => {
        const row = btn.closest('.slot-review-row');
        const input = row?.querySelector('input');
        const slotRef = input?.value.trim();
        if (!slotRef) { input?.focus(); return; }
        if (!FactoryCoreSchema.assetSlots.has(slotRef)) {
          summary.textContent = `未找到槽位：${slotRef}`;
          input?.focus();
          return;
        }
        focusAssetByCode(slotRef);
        list.querySelectorAll('.slot-review-row.previewed').forEach((el) => el.classList.remove('previewed'));
        row?.classList.add('previewed');
        summary.textContent = `已预览槽位：${slotRef}。确认无误后点击确认保存绑定。`;
      };
    });
  } catch (err) {
    summary.textContent = `读取失败：${err.message}`;
    list.innerHTML = '<div class="station-empty">后端资产接口不可用时无法审查槽位绑定。</div>';
  }
}

function slotReviewRowHtml(a) {
  if (a.bound) return `<div class="slot-review-row bound"><span>${a.name || a.asset_code}</span><b>${a.asset_code}</b><i>已绑定</i></div>`;
  const guess = a.model_ref || a.asset_code;
  return `<div class="slot-review-row bindable"><span>${a.name || a.asset_code}</span><b>${a.asset_code}</b><input value="${guess}" list="runtime-slot-options" aria-label="槽位引用" /><button type="button" data-preview-slot="${a.asset_code}">预览</button><button type="button" data-bind-slot="${a.asset_code}">确认</button></div>`;
}

function slotOptionsHtml() {
  const options = [...FactoryCoreSchema.assetSlots.entries()]
    .filter(([, slot]) => !slot.aliasOf)
    .slice(0, 500)
    .map(([code, slot]) => `<option value="${code}">${slot.kind || 'slot'} · ${slot.name || code}</option>`)
    .join('');
  return `<datalist id="runtime-slot-options">${options}</datalist>`;
}

sInput?.addEventListener('input', () => {
  const q = sInput.value.trim().toLowerCase();
  if (!q) { sRes.innerHTML = ''; return; }
  const hits = searchIndex().filter((it) => String(it.label).toLowerCase().includes(q) || String(it.id).toLowerCase().includes(q)).slice(0, 8);
  sRes.innerHTML = hits.map((h, i) => `<div class="sb-item" data-i="${i}"><b>${h.label}</b><span>${h.kind}</span></div>`).join('');
  [...sRes.children].forEach((el, i) => {
    el.onclick = () => {
      const h = hits[i]; sInput.value = h.label; sRes.innerHTML = '';
      if (h.object) handlePick({ kind: 'building', name: h.label, deviceId: h.id, object: h.object, buildingIndex: h.buildingIndex, center: h.center, height: h.height });
      else handlePick({ kind: 'device', name: h.label, deviceId: h.id, type: h.type, instanceId: h.instanceId });
    };
  });
});

// 园区总览 + 实时告警
function installSiteAwareSearch() {
  if (!sInput || !sRes) return;
  const input = sInput.cloneNode(true);
  sInput.replaceWith(input);
  let timer = null;
  let seq = 0;

  function renderHits(hits) {
    if (!hits.length) {
      sRes.innerHTML = '<div class="sb-empty">没有找到候选，试试 苏州 / 华东 / 德国 / 欧洲 / 海外</div>';
      return;
    }
    sRes.innerHTML = hits.map((h, i) => `<div class="sb-item" data-i="${i}"><b>${h.label}</b><span>${h.kind}</span></div>`).join('');
    [...sRes.children].forEach((el, i) => {
      el.onclick = () => {
        const h = hits[i]; input.value = h.label; sRes.innerHTML = '';
        if (h.site) {
          openMapAt(h.lat, h.lon, `<b>${h.label}</b><br>${h.address || ''}`, { site: h.site });
        } else if (h.object) {
          handlePick({ kind: 'building', name: h.label, deviceId: h.id, object: h.object, buildingIndex: h.buildingIndex, center: h.center, height: h.height, radius: h.radius });
        } else {
          handlePick({ kind: 'device', name: h.label, deviceId: h.id, type: h.type, instanceId: h.instanceId });
        }
      };
    });
  }

  async function runSearch() {
    const q = input.value.trim().toLowerCase();
    if (!q) { sRes.innerHTML = ''; return []; }
    const current = ++seq;
    const localHits = searchIndex().filter((it) => String(it.label).toLowerCase().includes(q) || String(it.id).toLowerCase().includes(q)).slice(0, 6);
    sRes.innerHTML = '<div class="sb-empty">正在搜索基地和地图候选...</div>';
    const siteHits = (await searchSiteCandidates(q)).map((it) => ({
      label: it.name || it.label,
      id: it.siteCode,
      kind: '基地/地图',
      site: it,
      lat: it.lat,
      lon: it.lon,
      address: it.address,
    }));
    if (current !== seq) return [];
    const hits = [...siteHits, ...localHits].slice(0, 8);
    renderHits(hits);
    return hits;
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(runSearch, 120);
  });
  input.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = sRes.querySelector('.sb-item');
    if (first) first.click();
    else {
      await runSearch();
      sRes.querySelector('.sb-item')?.click();
    }
  });
}
installSiteAwareSearch();

objectStatusPanel = createObjectStatusPanel({
  body: document.getElementById('object-status-body-inline'),
  moreButton: document.getElementById('object-status-more'),
  getSite: () => activeSite,
  fetchStatus: fetchObjectStatus,
});

const alarmPanel = createAlarmPanel({
  body: document.getElementById('alarm-list'),
  refreshButton: document.getElementById('alarm-refresh'),
  getSite: () => activeSite,
});

overview = initOverview({
  activeSite,
  onSelectSite: async (site) => {
    handlePick(null);
    window.__activeSite = site || null;
    await loadSiteScene(site);
    alarmPanel.refresh();
  },
});
document.getElementById('station-close')?.addEventListener('click', () => {
  const modal = document.getElementById('station-modal');
  if (modal) modal.hidden = true;
});
document.getElementById('open-slot-review')?.addEventListener('click', openSlotReview);
document.getElementById('slot-review-close')?.addEventListener('click', () => {
  const modal = document.getElementById('slot-review-modal');
  if (modal) modal.hidden = true;
});
document.getElementById('slot-review-modal')?.addEventListener('click', (e) => {
  if (e.target?.id === 'slot-review-modal') e.target.hidden = true;
});
document.getElementById('energy-detail-close')?.addEventListener('click', () => {
  const modal = document.getElementById('energy-detail-modal');
  if (modal) modal.hidden = true;
});
document.getElementById('energy-detail-modal')?.addEventListener('click', (e) => {
  if (e.target?.id === 'energy-detail-modal') e.target.hidden = true;
});
bindAuthAndSupplierModals();
topicLayers = createTopicLayerController({
  scene,
  getEnv: () => env,
  getBbox: () => currentBbox,
  getSite: () => activeSite,
  getOverview: () => overview,
  alarmBody: null,
  // 底部 dock 改由驾驶舱模块（电力/能源/热网）接管，主题层不再占用
  energyDock: null,
  onFocusAsset: focusAssetByCode,
});

// 底部驾驶舱 dock：电力 / 能源 / 热网 三块常驻面板（本地实时模拟，按园区体量校准）
const cockpitDock = createCockpitDock({
  dockEl: document.getElementById('energy-dock'),
  getSite: () => activeSite,
});

// 方向罗盘：表盘随相机方位自动旋转（N 红针恒指世界北向 +Z，即真实北/纬度增加方向）
const compassEl = document.createElement('div');
compassEl.className = 'dt-compass';
compassEl.title = '方位罗盘（随视角自动旋转）';
compassEl.innerHTML = `
  <div class="dt-compass-dial">
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <g class="needle-s"><polygon points="50,50 43,74 57,74" fill="rgba(232,234,238,.4)"/></g>
      <text x="50" y="88" class="cardinal s">S</text>
      <text x="86" y="56" class="cardinal">E</text>
      <text x="14" y="56" class="cardinal">W</text>
      <polygon class="needle-n" points="50,50 42,26 50,32 58,26"/>
      <text x="50" y="22" class="cardinal n">N</text>
    </svg>
  </div>
  <i class="dt-compass-hub"></i>`;
stageEl.appendChild(compassEl);
const compassDialEl = compassEl.querySelector('.dt-compass-dial');
const _northCam = new THREE.Vector3();

const viewPresetManager = createViewPresetManager({ camera, controls });
const clippingManager = createClippingManager(scene);
const explodeController = createExplodeController(scene);
const annotationManager = createAnnotationManager({ container: stageEl, camera, scene });
const measurementTool = createMeasurementTool({ container: stageEl, camera, scene, renderer });
const xrayController = createXrayController(scene);
const pointTagManager = createPointTagManager({ scene, camera });
const alarmFlasher = createAlarmFlasher(scene);
// [TWIN-FUSION] 引擎延后接线：平台 alarmFlasher/topicLayers 此时才创建
twinEngine?.attach({ alarmFlasher, topicLayers });
const dayNightController = createDayNightController({
  scene,
  renderer,
  camera,
  // 雾程随园区实际尺度伸缩：真实园区（数公里）与合成小场景都能获得正确的景深氛围
  getFogExtent: () => {
    const r = Math.max(120, Math.hypot(currentBbox.max.x - currentBbox.min.x, currentBbox.max.z - currentBbox.min.z) / 2);
    return { near: r * 1.1, far: r * 6.5 };
  },
});
// 初始即应用夜间预设（近黑天空 + 低照度），而非默认场景的中间态灰
dayNightController.refresh();
let activeExplodeGroup = scene;
let placingAnnotation = false;

function getActiveExplodeGroup() {
  return scene;
}

function bindAuthAndSupplierModals() {
  const bindClose = (id, closeId) => {
    const modal = document.getElementById(id);
    document.getElementById(closeId)?.addEventListener('click', () => { if (modal) modal.hidden = true; });
    modal?.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
  };
  bindClose('login-modal', 'login-close');
  bindClose('supplier-modal', 'supplier-close');
  bindClose('readiness-modal', 'readiness-close');
  document.getElementById('open-login')?.addEventListener('click', () => {
    logout();
    location.reload();
  });
  document.getElementById('login-submit')?.addEventListener('click', async () => {
    const status = document.getElementById('login-status');
    const username = document.getElementById('login-user')?.value.trim();
    const password = document.getElementById('login-pass')?.value || '';
    if (!username || !password) { if (status) status.textContent = '请输入用户名和密码。'; return; }
    try {
      const data = await login(apiBase(), username, password);
      if (status) status.textContent = `登录成功：${data.user?.role || 'USER'}`;
    } catch (err) {
      if (status) status.textContent = `登录失败：${err.message}`;
    }
  });
  document.getElementById('open-supplier')?.addEventListener('click', () => {
    const modal = document.getElementById('supplier-modal');
    if (modal) modal.hidden = false;
    renderSupplierPackages();
  });
  document.getElementById('supplier-submit')?.addEventListener('click', async () => {
    const status = document.getElementById('supplier-status');
    const payload = {
      vendorName: document.getElementById('supplier-name')?.value.trim(),
      systemType: document.getElementById('supplier-system')?.value.trim(),
      reference: document.getElementById('supplier-ref')?.value.trim(),
      scope: document.getElementById('supplier-scope')?.value.trim(),
      siteCode: activeSite?.siteCode || activeSite?.site_code || null,
    };
    if (!payload.vendorName || !payload.systemType || !payload.reference) {
      if (status) status.textContent = '厂家名称、系统类型、接口或模型引用为必填。';
      return;
    }
    try {
      const result = await saveSupplierPackage(payload);
      if (status) status.textContent = `已提交审核：${result.package?.status || 'PENDING_REVIEW'} / ${result.package?.id || ''}`;
      await renderSupplierPackages();
    } catch (err) {
      if (status) status.textContent = `提交失败：${err.message}。请先登录授权。`;
    }
  });
  document.getElementById('open-readiness')?.addEventListener('click', async () => {
    const modal = document.getElementById('readiness-modal');
    if (modal) modal.hidden = false;
    await renderReadiness();
  });
}

async function renderReadiness() {
  const list = document.getElementById('readiness-list');
  if (!list) return;
  list.innerHTML = '<div class="station-empty">正在检查部署状态...</div>';
  try {
    const data = await fetchReadiness();
    const c = data.checks || {};
    const rows = [
      ['数据库连接', c.database],
      ['基地台账', c.sites > 0, `${c.sites || 0} 个`],
      ['资产台账', c.assets > 0, `${c.assets || 0} 个`],
      ['专题绑定', c.topicBindings > 0, `${c.topicBindings || 0} 条`],
      ['24h遥测', c.telemetry24h > 0, `${c.telemetry24h || 0} 条`],
      ['模型版本', c.modelVersions > 0, `${c.modelVersions || 0} 个`],
      ['前端构建', c.frontendDist],
      ['JWT密钥', c.jwtSecretConfigured, c.jwtSecretConfigured ? '已配置' : '使用开发默认值'],
      ['NODE_ENV', c.productionNodeEnv, c.nodeEnv || 'development'],
      ['公开演示GET', !c.publicDemoGets, c.publicDemoGets ? 'demo open' : 'closed'],
      ['大文件上传', c.streamingUpload, c.streamingUpload ? 'streaming' : 'buffered MVP'],
    ];
    list.innerHTML = `<div class="readiness-head ${data.ready ? 'ready' : 'warn'}">${data.ready ? '已具备演示部署条件' : '部署条件未完整'} · ${data.mode}</div>`
      + rows.map(([name, ok, note]) => `<div class="readiness-row ${ok ? 'ok' : 'bad'}"><span>${name}</span><b>${ok ? 'OK' : 'TODO'}</b><i>${note || ''}</i></div>`).join('')
      + `<div class="station-empty">${(data.next || []).join(' / ')}</div>`;
  } catch (err) {
    list.innerHTML = `<div class="station-empty">检查失败：${err.message}</div>`;
  }
}

async function renderSupplierPackages() {
  const list = document.getElementById('supplier-list');
  if (!list) return;
  list.innerHTML = '<div class="station-empty">正在读取厂家接入包...</div>';
  try {
    const [{ items = [] }, versionData] = await Promise.all([fetchSupplierPackages(), fetchModelVersions()]);
    const versionsByPackage = new Map();
    (versionData.items || []).forEach((v) => {
      const listForPackage = versionsByPackage.get(v.supplier_package_id) || [];
      listForPackage.push(v);
      versionsByPackage.set(v.supplier_package_id, listForPackage);
    });
    if (!items.length) {
      list.innerHTML = '<div class="station-empty">暂无厂家接入包。</div>';
      return;
    }
    list.innerHTML = items.slice(0, 12).map((p) => supplierRowHtml(p, versionsByPackage.get(p.id) || [])).join('');
    list.querySelectorAll('[data-supplier-action]').forEach((btn) => {
      btn.onclick = async () => {
        btn.textContent = '处理中';
        try {
          await updateSupplierPackageStatus(btn.dataset.supplierId, btn.dataset.supplierAction);
          await renderSupplierPackages();
        } catch (err) {
          btn.textContent = '失败';
          const status = document.getElementById('supplier-status');
          if (status) status.textContent = `审核失败：${err.message}`;
        }
      };
    });
  } catch (err) {
    list.innerHTML = `<div class="station-empty">读取失败：${err.message}。请先登录授权。</div>`;
  }
}

function supplierRowHtml(p, versions = []) {
  const status = p.status || 'PENDING_REVIEW';
  const disabled = status === 'APPROVED' || status === 'REJECTED';
  const latest = versions[0];
  const fileState = latest ? (latest.file_available ? '文件就绪' : '文件待部署') : '未生成版本';
  const versionText = latest ? `模型版本 ${versions.length} · ${fileState} · ${latest.model_ref}` : p.reference;
  return `<div class="supplier-row ${String(status).toLowerCase()}"><span><b>${p.vendor_name}</b><i>${p.system_type} · ${p.scope || p.site_code || '--'}</i></span><em>${status}</em><small>${versionText}</small><button type="button" data-supplier-id="${p.id}" data-supplier-action="APPROVED" ${disabled ? 'disabled' : ''}>通过</button><button type="button" data-supplier-id="${p.id}" data-supplier-action="REJECTED" ${disabled ? 'disabled' : ''}>驳回</button><button type="button" data-supplier-id="${p.id}" data-supplier-action="ITERATING_LEGACY">迭代</button></div>`;
}

// 园区地图定位 (Leaflet+OSM)；点选基地 → 回到该园区三维鸟瞰图
initMap({
  onEnterBase: async (site) => {
    handlePick(null);
    window.__activeSite = site || null;
    await loadSiteScene(site);
    alarmPanel.refresh();
  },
});

let frames = 0;
let fpsT = performance.now();

// ── ResizeObserver：中屏容器尺寸变化(含左右栏折叠)→更新相机与渲染尺寸 ──────
function resize() {
  // 多级兜底，保证 w/h 永远 ≥1，绝不产生 aspect=0 的退化投影(导致全黑)
  const w = stageEl.clientWidth || window.innerWidth || 1280;
  const h = stageEl.clientHeight || window.innerHeight || 720;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}
let resizeRaf = 0;
new ResizeObserver(() => {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(resize);
}).observe(stageEl);
resize();

// ── 移动端动态视口高度：--vh 修正微信/Safari 把 100vh 算进底部工具栏 ──
function setVh() {
  document.documentElement.style.setProperty('--vh', `${(window.innerHeight || document.documentElement.clientHeight || 720) * 0.01}px`);
}
setVh();
// window resize 真正联动 3D 渲染器（此前 ui/layout.js 未监听 window resize，光 dispatch 没人接）
window.addEventListener('resize', () => { setVh(); resize(); });
// 横竖屏切换：等旋转稳定后重算高度 + 联动 3D 渲染器 aspect/分辨率
window.addEventListener('orientationchange', () => setTimeout(() => { setVh(); resize(); }, 250));
// 布局(媒体查询)切换/首屏后强制触发一次 resize，逼迫渲染器按手机实际宽高重绘
setTimeout(() => window.dispatchEvent(new Event('resize')), 300);

// 移动端：把侧栏折叠按钮提升到 body 层(脱离面板 backdrop-filter 包含块)，使其 position:fixed 能真正钉在屏幕角
const _mqMobile = window.matchMedia('(max-width: 1024px)');
function _relocateSideToggles() {
  // :not([data-fab]) 排除已创建的浮角按钮，防止 matchMedia change 重跑时重复创建
  document.querySelectorAll('.side-toggle:not([data-fab])').forEach((btn) => {
    if (btn.dataset.relocated === '1') return;
    btn.dataset.relocated = '1';
    if (!_mqMobile.matches) return; // 桌面端不处理，保留原 ‹/› 折叠按钮
    const isLeft = !!btn.closest('#side-left');
    btn.hidden = true; // 隐藏面板内的原按钮，改用下面的浮角按钮
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = `side-toggle ${isLeft ? 'toggle-left' : 'toggle-right'}`;
    fab.dataset.fab = '1';
    fab.textContent = '☰';
    fab.setAttribute('aria-label', isLeft ? '左侧菜单' : '右侧菜单');
    // 直接绑定点击(独立于 initLayout 的监听时序，杜绝双触发)：切 -collapsed → CSS 反转显示面板
    fab.addEventListener('click', (e) => {
      e.stopPropagation();
      document.body.classList.toggle(isLeft ? 'nav-left' : 'nav-right');
    });
    document.body.appendChild(fab);
  });
}
_relocateSideToggles();
_mqMobile.addEventListener('change', _relocateSideToggles);
// 选了平台模块后自动收起侧栏(便于查看新模块卡片；移动端导航闭环)
document.getElementById('platform-module-nav')?.addEventListener('click', (e) => {
  if (e.target.closest('[data-page-id]')) document.body.classList.remove('nav-left', 'nav-right');
});

// ── 移动端汉堡菜单：点击展开/收起左侧抽屉（严格 click，外部点击/选中菜单自动收起） ──
const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
if (mobileMenuToggle) {
  mobileMenuToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    document.body.classList.toggle('nav-open');
  });
  document.addEventListener('click', (e) => {
    if (!document.body.classList.contains('nav-open')) return;
    const left = document.getElementById('side-left');
    if (left && !left.contains(e.target) && !mobileMenuToggle.contains(e.target)) document.body.classList.remove('nav-open');
  });
  document.getElementById('platform-module-nav')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-page-id]')) document.body.classList.remove('nav-open');
  });
}

// ESC / 点击"复位园区视角"按钮回到园区全景
function resetCampusView() {
  fitCameraToBox(camera, controls, currentBbox, 1.4);
  tuneSceneForExtent(currentBbox);
  dayNightController.refresh(); // 站点/视角复位后按新园区尺度重算雾程
}
function bindBackToCampus() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { updateSelectionUI(null); resetCampusView(); }
  });
  document.querySelector('[data-level="park"]')?.addEventListener('click', () => {
    updateSelectionUI(null);
    resetCampusView();
  });
}
bindBackToCampus();

// 3D 工具栏：视角预设、剖切、爆炸图、标注、测量、X-Ray、日间/夜间
function init3DTools() {
  const bar = document.createElement('div');
  bar.className = 'dt3d-tools';
  bar.innerHTML = `
    <a id="back-to-catalog" class="dt3d-tool-link" href="https://luckway.org/tech/" title="返回科技项目实践目录">返回目录</a>
    <select id="view-preset-select" title="视角预设"><option value="">视角预设</option></select>
    <button id="xray-toggle" type="button" title="X-Ray 透视">X-Ray</button>
    <button id="point-tags-toggle" type="button" title="实时测点标签">测点</button>
    <div class="dt3d-dropdown" data-dropdown="env">
      <button type="button" class="dt3d-dropdown-trigger" title="日间/夜间">环境特效 ▾</button>
      <div class="dt3d-dropdown-menu">
        <div class="dt3d-group-row">
          <button id="mode-day" type="button" title="日间">日间</button>
          <button id="mode-night" type="button" title="夜间">夜间</button>
        </div>
      </div>
    </div>
    <div class="dt3d-dropdown" data-dropdown="more">
      <button type="button" class="dt3d-dropdown-trigger" title="剖切/爆炸图/标注测量">更多工具 ▾</button>
      <div class="dt3d-dropdown-menu">
        <div class="dt3d-group">
          <span class="dt3d-group-label">剖切</span>
          <div class="dt3d-group-row">
            <button id="clip-x" type="button" title="X 剖切">X 剖</button>
            <button id="clip-y" type="button" title="Y 剖切">Y 剖</button>
            <button id="clip-z" type="button" title="Z 剖切">Z 剖</button>
            <button id="clip-off" type="button" title="关闭剖切">关剖</button>
          </div>
          <input id="clip-offset" type="range" min="-200" max="200" value="0" title="剖切偏移" />
        </div>
        <button id="explode-toggle" type="button" title="爆炸图">爆炸图</button>
        <div class="dt3d-group">
          <span class="dt3d-group-label">标注 / 测量</span>
          <div class="dt3d-group-row">
            <button id="annotate-toggle" type="button" title="添加标注">+标注</button>
            <button id="measure-distance" type="button" title="距离">距离</button>
            <button id="measure-area" type="button" title="面积">面积</button>
            <button id="measure-angle" type="button" title="角度">角度</button>
            <button id="measure-height" type="button" title="高度">高度</button>
            <button id="measure-clear" type="button" title="清除">清除</button>
          </div>
        </div>
      </div>
    </div>
    <div class="dt3d-dropdown" data-dropdown="theme">
      <button type="button" class="dt3d-dropdown-trigger" title="切换视觉风格">视觉风格 ▾</button>
      <div class="dt3d-dropdown-menu">
        <div class="dt3d-group-row">
          <button type="button" data-theme-set="" class="active">标准深色</button>
          <button type="button" data-theme-set="cyberpunk">赛博霓虹</button>
          <button type="button" data-theme-set="glass">科幻毛玻璃</button>
          <button type="button" data-theme-set="executive">现代商务</button>
        </div>
      </div>
    </div>
  `;
  stageEl.appendChild(bar);

  const presetSelect = bar.querySelector('#view-preset-select');
  getDefaultPresets().forEach((p) => {
    const opt = document.createElement('option');
    opt.value = JSON.stringify(p);
    opt.textContent = p.name;
    presetSelect.appendChild(opt);
  });
  fetchViewPresets({ siteCode: activeSite?.siteCode || activeSite?.site_code }).then((data) => {
    (data.items || []).forEach((p) => {
      const opt = document.createElement('option');
      opt.value = JSON.stringify(p);
      opt.textContent = `☆ ${p.name}`;
      presetSelect.appendChild(opt);
    });
  }).catch(() => {});
  presetSelect.addEventListener('change', () => {
    if (!presetSelect.value) return;
    viewPresetManager.applyPreset(JSON.parse(presetSelect.value));
  });

  bar.querySelector('#clip-x').onclick = () => clippingManager.setAxis('x', Number(bar.querySelector('#clip-offset').value));
  bar.querySelector('#clip-y').onclick = () => clippingManager.setAxis('y', Number(bar.querySelector('#clip-offset').value));
  bar.querySelector('#clip-z').onclick = () => clippingManager.setAxis('z', Number(bar.querySelector('#clip-offset').value));
  bar.querySelector('#clip-off').onclick = () => clippingManager.disable();
  bar.querySelector('#clip-offset').addEventListener('input', (e) => clippingManager.setOffset(Number(e.target.value)));
  bar.querySelector('#explode-toggle').onclick = () => {
    const group = getActiveExplodeGroup();
    if (group !== activeExplodeGroup) {
      activeExplodeGroup = group;
      explodeController.setGroup(group);
    }
    explodeController.toggle(0.6);
  };
  bar.querySelector('#annotate-toggle').onclick = () => { placingAnnotation = !placingAnnotation; bar.querySelector('#annotate-toggle').classList.toggle('active', placingAnnotation); };

  // Measurement wiring
  function setMeasureBtn(mode) {
    measurementTool.setMode(mode);
    ['distance', 'area', 'angle', 'height'].forEach((m) => bar.querySelector(`#measure-${m}`).classList.toggle('active', mode === m));
  }
  bar.querySelector('#measure-distance').onclick = () => setMeasureBtn('distance');
  bar.querySelector('#measure-area').onclick = () => setMeasureBtn('area');
  bar.querySelector('#measure-angle').onclick = () => setMeasureBtn('angle');
  bar.querySelector('#measure-height').onclick = () => setMeasureBtn('height');
  bar.querySelector('#measure-clear').onclick = () => measurementTool.clear();

  // X-Ray wiring
  bar.querySelector('#xray-toggle').onclick = () => {
    const active = xrayController.toggle(0.35);
    bar.querySelector('#xray-toggle').classList.toggle('active', active);
  };

  // Day / night wiring
  ['day', 'night'].forEach((m) => {
    bar.querySelector(`#mode-${m}`).onclick = () => {
      dayNightController.setMode(m);
      ['day', 'night'].forEach((n) => bar.querySelector(`#mode-${n}`).classList.toggle('active', n === m));
    };
  });

  // 实时测点标签
  bar.querySelector('#point-tags-toggle').onclick = () => {
    const active = pointTagManager.toggle();
    if (active && pointTagManager.load) {
      pointTagManager.load(activeSite?.siteCode || activeSite?.site_code || 'SITE-EAST-01');
    }
    bar.querySelector('#point-tags-toggle').classList.toggle('active', active);
    showToast(active ? '实时测点标签已开启' : '实时测点标签已关闭');
  };

  // 下拉菜单：点击触发器切换 .open；点击工具栏外部收起；切换互斥；内部按钮点击不收起（严格 click，无 hover）
  bar.querySelectorAll('.dt3d-dropdown').forEach((dd) => {
    const trigger = dd.querySelector('.dt3d-dropdown-trigger');
    trigger.addEventListener('click', () => {
      const wasOpen = dd.classList.contains('open');
      bar.querySelectorAll('.dt3d-dropdown.open').forEach((o) => { if (o !== dd) o.classList.remove('open'); });
      dd.classList.toggle('open', !wasOpen);
    });
  });
  document.addEventListener('click', (e) => {
    if (bar.contains(e.target)) return;
    bar.querySelectorAll('.dt3d-dropdown.open').forEach((o) => o.classList.remove('open'));
  });

  // 视觉风格切换：<html data-theme> 驱动 CSS 变量全局换肤；localStorage 记忆；默认标准深色(data-theme 不设)
  const VISUAL_THEMES = ['cyberpunk', 'glass', 'executive'];
  const VISUAL_THEME_KEY = 'twin-visual-theme';
  function applyVisualTheme(theme) {
    if (VISUAL_THEMES.includes(theme)) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    bar.querySelectorAll('[data-theme-set]').forEach((b) => b.classList.toggle('active', b.dataset.themeSet === (theme || '')));
  }
  applyVisualTheme(localStorage.getItem(VISUAL_THEME_KEY) || '');
  bar.querySelectorAll('[data-theme-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const theme = btn.dataset.themeSet;
      applyVisualTheme(theme);
      if (theme) localStorage.setItem(VISUAL_THEME_KEY, theme); else localStorage.removeItem(VISUAL_THEME_KEY);
      btn.closest('.dt3d-dropdown')?.classList.remove('open');
      showToast(`视觉风格：${btn.textContent.trim()}`);
    });
  });

  // 点击画布放置标注（仅标注模式下触发，且阻止拾取）
  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (!placingAnnotation) return;
    e.stopImmediatePropagation();
  }, { capture: true });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!placingAnnotation) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(scene.children, true);
    if (!hits.length) return;
    const p = hits[0].point;
    const text = window.prompt('请输入标注内容:', '现场问题');
    if (!text) return;
    const user = getAuthUser();
    saveAnnotation({ assetCode: null, text, position: { x: p.x, y: p.y, z: p.z }, author: user?.username || 'operator' })
      .then((ann) => annotationManager.add({ id: ann.id, text: ann.text, position: ann.position, onClick: () => window.alert(ann.text) }))
      .catch((err) => console.warn('save annotation failed', err));
    placingAnnotation = false;
    bar.querySelector('#annotate-toggle').classList.remove('active');
  });
}
init3DTools();

// 加载已有标注
function loadAnnotations() {
  fetchAnnotations({ resolved: false }).then((data) => {
    annotationManager.clear();
    (data.items || []).forEach((ann) => {
      annotationManager.add({ id: ann.id, text: ann.text, position: ann.position, color: ann.color, onClick: () => window.alert(ann.text) });
    });
  }).catch(() => {});
}
loadAnnotations();

// 视图控制：公开展示仅保留园区鸟瞰单层级（L2-L4 下钻功能已取消）
function handleLevel(level) {
  if (level === 'park' || level === 'campus' || level === 'L1') {
    showToast('已复位园区鸟瞰视角');
    if (env.batched) env.batched.visible = true;
    let count = 0;
    for (const b of env.buildings || []) count += b.userData?.kind === 'building-batched' ? b.userData.meta.length : 1;
    updateSiteHud(activeSite, activeScene, count, level4.count);
    resetCampusView();
  }
}

function getEnv() {
  return env;
}

initLayout({
  onResize: resize,
  onLevel: handleLevel,
  onLayerToggle: (systemCode, enabled) => {
    topicLayers?.setLayer(systemCode, enabled);
    // [TWIN-FUSION] 双向桥接：canonical(ELECTRICAL…) → 用户 tag(Power…) 驱动 CAD 底图筛选
    const _u = twinEngine?.CANONICAL_TO_USER?.[systemCode];
    if (_u) twinEngine.toggleThematicLayer(_u, enabled);
    const name = systemCode === 'ELECTRICAL' ? '电力' : systemCode === 'THERMAL' ? '热网' : systemCode === 'ENERGY' ? '能源' : systemCode === 'SAFETY' ? '安全' : systemCode;
    showToast(`${name} 专题图层${enabled ? '开启' : '关闭'}`);
  },
});

const platformShell = initPlatformShell({
  onNavigate: (page) => {
    if (page?.id === 'twin-3d') resize();
  },
  context: {
    get siteCode() { return activeSite?.siteCode || activeSite?.site_code || 'SITE-EAST-01'; },
    get site() { return activeSite; },
    get scene() { return activeScene; },
    get assetCode() { return null; },
    get userRole() { return getAuthUser()?.role || 'VIEWER'; },
  },
});

// 视频墙弹窗骨架（真实流地址在 camera-assets 中登记，生产环境接入 HLS/WebRTC）
window.__openVideoWall = () => {
  showPlatformModal({
    title: '视频监控预览',
    width: 'min(900px,90vw)',
    confirmText: '关闭',
    bodyHtml: `
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;">
        <div style="aspect-ratio:16/9;background:#111;border-radius:8px;display:flex;align-items:center;justify-content:center;">占位：摄像头 1<br><small>现场部署时替换为真实视频流</small></div>
        <div style="aspect-ratio:16/9;background:#111;border-radius:8px;display:flex;align-items:center;justify-content:center;">占位：摄像头 2<br><small>现场部署时替换为真实视频流</small></div>
        <div style="aspect-ratio:16/9;background:#111;border-radius:8px;display:flex;align-items:center;justify-content:center;">占位：摄像头 3<br><small>现场部署时替换为真实视频流</small></div>
      </div>
      <div style="margin-top:12px;padding-top:12px;border-top:1px solid #1f2937;color:#94a3b8;font-size:12px;">接入方式：登记 /api/camera-assets，生产环境通过流媒体网关转 HLS/WebRTC。</div>
    `,
  });
};

// 平台侧聚焦巡检路线（由卡片触发）
window.__twinFocusRoute = (route) => {
  if (!route || !Array.isArray(route.checkpoints)) return;
  route.checkpoints.forEach((cp, i) => {
    if (cp.position) {
      annotationManager.add({ id: `ir-${route.id}-${i}`, text: `${i + 1}. ${cp.name || '检查点'}`, position: cp.position, color: '#67e8f9' });
    }
  });
  (async () => {
    for (const cp of route.checkpoints) {
      if (cp.assetCode) focusAssetByCode(cp.assetCode);
      else if (cp.position) viewPresetManager.applyPreset({ cameraPosition: { x: cp.position.x + 30, y: cp.position.y + 30, z: cp.position.z + 30 }, target: cp.position, fov: 60 });
      await new Promise((r) => setTimeout(r, 1200));
    }
  })();
};

// 园区参观漫游（驾驶舱/大屏卡片触发）
window.__startCampusTour = () => {
  if (camTween) return;
  const waypoints = [
    { pos: [180, 120, 180], target: [0, 0, 0] },
    { pos: [80, 60, 80], target: [30, 0, 20] },
    { pos: [-60, 50, 100], target: [-40, 0, 10] },
    { pos: [0, 140, -120], target: [0, 0, 0] },
  ];
  let idx = 0;
  showToast('开始园区自动漫游');
  function flyNext() {
    if (idx >= waypoints.length) { showToast('园区漫游结束'); return; }
    const wp = waypoints[idx++];
    camTween = { fromP: camera.position.clone(), toP: new THREE.Vector3(...wp.pos), fromT: controls.target.clone(), toT: new THREE.Vector3(...wp.target), t: 0 };
    setTimeout(flyNext, 3500);
  }
  flyNext();
};
window.__stopCampusTour = () => { camTween = null; showToast('已停止漫游'); };
window.__toggleXray = () => {
  const active = xrayController.toggle(0.35);
  showToast(active ? 'X-Ray 透视已开启' : 'X-Ray 透视已关闭');
};
// 站房入口卡片（stationLink）跳转：切专题图层 + 打开站房详情
window.__focusStation = (layerCode, name, kind, code) => {
  topicLayers?.setLayer(layerCode, true);
  const _u = twinEngine?.CANONICAL_TO_USER?.[layerCode];
  if (_u) twinEngine.toggleThematicLayer(_u, true);
  window.__openStationModal?.(name, kind, code);
};

// 数据大屏模式：轮播平台页面
initBigScreenMode();
function initBigScreenMode() {
  const app = document.getElementById('app');
  if (!app) return;
  const bar = document.createElement('div');
  bar.className = 'big-screen-toolbar';
  bar.innerHTML = `
    <button id="bigscreen-toggle" type="button">🖥 大屏</button>
    <button id="bigscreen-next" type="button" hidden>下一页</button>
    <button id="bigscreen-exit" type="button" hidden>退出</button>
  `;
  document.body.appendChild(bar);

  const shell = platformShell;
  let playlist = [{ pageId: 'bigscreen', durationSec: 30 }, { pageId: 'cockpit', durationSec: 20 }, { pageId: 'energy', durationSec: 20 }, { pageId: 'alarms', durationSec: 20 }, { pageId: 'safety', durationSec: 20 }];
  let index = 0;
  let timer = null;
  let progressEl = null;

  function stop() {
    clearInterval(timer);
    timer = null;
    if (progressEl) { progressEl.remove(); progressEl = null; }
  }
  function next() {
    if (!shell) return;
    index = (index + 1) % playlist.length;
    shell.setActivePage(playlist[index].pageId);
    schedule();
  }
  function schedule() {
    stop();
    const item = playlist[index];
    if (!item || !item.durationSec) return;
    progressEl = document.createElement('div');
    progressEl.className = 'big-screen-progress';
    progressEl.style.width = '0%';
    app.appendChild(progressEl);
    requestAnimationFrame(() => { if (progressEl) progressEl.style.width = '100%'; });
    progressEl.style.transitionDuration = `${item.durationSec}s`;
    timer = setInterval(next, item.durationSec * 1000);
  }
  function toggle() {
    const active = app.classList.toggle('big-screen-mode');
    document.getElementById('bigscreen-next').hidden = !active;
    document.getElementById('bigscreen-exit').hidden = !active;
    if (active) {
      index = 0;
      shell.setActivePage(playlist[0].pageId);
      schedule();
      resize();
    } else {
      stop();
      shell.setActivePage('cockpit');
      resize();
    }
  }

  document.getElementById('bigscreen-toggle').onclick = toggle;
  document.getElementById('bigscreen-next').onclick = next;
  document.getElementById('bigscreen-exit').onclick = () => { app.classList.remove('big-screen-mode'); stop(); resize(); };
}

// ── 主循环 (WebGPU 用 setAnimationLoop，内部处理 async) ─────────────────────
renderer.render(scene, camera); // 显式首帧，确保即使 rAF 异常也有画面

let lastFrameTime = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  lastFrameTime = now;

  if (camTween) {
    camTween.t = Math.min(1, camTween.t + 0.045);
    const k = camTween.t < 0.5 ? 2 * camTween.t * camTween.t : 1 - Math.pow(-2 * camTween.t + 2, 2) / 2; // easeInOut
    camera.position.lerpVectors(camTween.fromP, camTween.toP, k);
    controls.target.lerpVectors(camTween.fromT, camTween.toT, k);
    camera.lookAt(controls.target);          // 补间期间手动对准目标(避免 controls 覆盖→不居中)
    if (camTween.t >= 1) camTween = null;
  } else {
    controls.update();                       // 仅非补间时让 controls 接管
  }
  // 罗盘：把世界北向 (+Z) 投到相机屏幕空间，表盘旋转角 = 北向偏离屏幕上方的角度
  _northCam.set(0, 0, 1).transformDirection(camera.matrixWorldInverse);
  compassDialEl.style.transform = `rotate(${Math.atan2(_northCam.x, _northCam.y)}rad)`;
  measurementTool.updateLabels();
  pointTagManager.update();
  renderer.render(scene, camera);
  annotationManager.update();

  // 更新场景动画与专题图层
  frames += 1;
  topicLayers?.update(now);
  twinEngine?.update(now); // [TWIN-FUSION] 驱动设备告警脉冲
});

// ── DEV 调试句柄 (仅开发模式，便于运行时验证与手动调试) ─────────────────────
if (import.meta.env.DEV) {
  window.__twin = {
    renderer, scene, camera, controls, level1, level4,
    applyAssetTree, applyCadImage, getEnv: () => env,
    // [TWIN-FUSION] CAD 引擎控制台命令(冒烟测试用)
    twinEngine,
    cad: () => twinEngine,
    focusBuilding: (uid) => {
      const g = twinEngine?.focusBuilding(uid);
      const bb = twinEngine?.getBuildingBbox(uid);
      if (bb) fitCameraToBox(camera, controls, bb);
      return g;
    },
    toggleLayer: (tag, on) => twinEngine?.toggleThematicLayer(tag, on),
    sensor: (uid, data) => twinEngine?.updateSensorStreams(uid, data),
    resolve: (id) => twinEngine?.resolveAsset(id),
    counts: () => ({
      buildings: level1.buildings.length,
      instances: level4.count,
      instanceMap: FactoryCoreSchema.instanceMap.size,
      drawCalls: renderer.info.render.drawCalls,
      fps: Math.round((frames * 1000) / (performance.now() - fpsT + 1)) || 0,
      backend,
    }),
  };
}
