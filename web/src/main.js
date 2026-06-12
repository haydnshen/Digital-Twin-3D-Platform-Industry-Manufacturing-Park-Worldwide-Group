import './ui/layout.css';
import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import Stats from 'stats-gl';
import { createRenderer } from './core/renderer.js';
import { createScene, createControls } from './core/scene.js';
import { initLayout } from './ui/layout.js';
import { buildLevel1Env, fitCameraToBox } from './levels/level1-env.js';
import { buildLevel4Assets } from './levels/level4-assets.js';
import { setupPicking } from './interaction/picking.js';
import { createXrayMaterial } from './materials/xrayMaterial.js';
import { createLabelPanel } from './ui/label-panel.js';
import { FactoryCoreSchema } from './data/schema.js';
import { initUploadEntry } from './ui/upload.js';
import { createDataClient } from './data/data-client.js';
import { buildFromAssetTree } from './levels/from-asset-tree.js';
import { initOverview } from './ui/overview.js';
import { initMap } from './ui/map.js';
import { FactoryCoreSchema as Schema } from './data/schema.js';

const canvas = document.getElementById('gfx');
const stageEl = document.getElementById('stage');

// ?webgl=1 强制回退到 WebGL2 (验证回退路径)
const forceWebGL = new URLSearchParams(location.search).has('webgl');

const { renderer, backend } = await createRenderer(canvas, { forceWebGL });
document.getElementById('renderer-backend').textContent = `renderer: ${backend}`;
document.getElementById('stat-backend').textContent = backend;

const { scene, camera } = createScene();
const controls = createControls(camera, renderer.domElement);

// ── Stage 2 · Level 1 园区白模 (footprint+height 拉伸 + clay NodeMaterial) ───
scene.add(new THREE.GridHelper(600, 60, 0x2a5f66, 0x163238));
const level1 = await buildLevel1Env();
scene.add(level1.group);
fitCameraToBox(camera, controls, level1.bbox);

// ── Stage 3 · Level 4 海量设备 (BatchedMesh) 铺在园区地面 ────────────────────
const _size = level1.bbox.getSize(new THREE.Vector3());
const _center = level1.bbox.getCenter(new THREE.Vector3());
const level4 = buildLevel4Assets({
  count: 1200,
  center: [_center.x, _center.z],
  extent: Math.max(_size.x, _size.z) * 0.62,
});
scene.add(level4.mesh);

// 当前场景环境(可被上传的资产树替换)；拾取与图层都读这里
let env = { group: level1.group, buildings: level1.buildings, batched: level4.mesh };
let cadPlane = null;

// ── Stage 5 · 画布外标签面板 (选中驱动) ─────────────────────────────────────
const labelPanel = createLabelPanel();
const selectedCard = document.getElementById('selected-card');

// 资产树上传 → 自动生成白模建筑 + 设备方盒 (真实数据驱动场景)
function applyAssetTree(text) {
  const built = buildFromAssetTree(text);
  if (!built) return null;
  scene.remove(env.group);
  if (env.batched) scene.remove(env.batched);
  env.group?.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  scene.add(built.group);
  scene.add(built.batched);
  env = { group: built.group, buildings: built.buildings, batched: built.batched };
  fitCameraToBox(camera, controls, built.bbox);
  labelPanel.onSelect(null);
  selectedCard.innerHTML = '<span>未选中对象</span>';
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
initUploadEntry({ onAssetTree: applyAssetTree, onCadImage: applyCadImage });

// 实时数据走后端 WebSocket (不直连 EMQX)；命中当前选中设备时刷新面板
createDataClient({ onTelemetry: (id, data) => labelPanel.pushTelemetry(id, data) });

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
}

// ── 相机 45°斜俯视飞向目标 (补间动画) ───────────────────────────────────────
let camTween = null;
function flyTo(targetVec, dist) {
  const dir = new THREE.Vector3(1, 1.25, 1).normalize();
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

// ── 统一选中处理 (拾取与搜索共用) ───────────────────────────────────────────
function handlePick(sel) {
  clearFocus();
  if (xrayActive) toggleBuildingXray(xrayActive.mesh);
  if (!sel) { selectedCard.innerHTML = '<span>未选中对象</span>'; labelPanel.onSelect(null); return; }
  selectedCard.innerHTML = `<strong>${sel.name}</strong><br><span>ID: ${sel.deviceId || '--'} · ${sel.type || sel.kind}</span>`;
  labelPanel.onSelect(sel);
  if (sel.kind === 'building' && sel.object) {
    dimAllBuildingsExcept(sel.object, true);
    toggleBuildingXray(sel.object);
    flyTo(sel.object.position.clone(), buildingDist(sel.object));
  } else if (sel.kind === 'device') {
    dimAllBuildingsExcept(null, false);
    if (sel.instanceId != null) flyToInstance(sel.instanceId);
  }
}
setupPicking({ renderer, camera, getTargets: () => ({ batched: env.batched, buildings: env.buildings }), onPick: handlePick });

// ── 左下角搜索：园区/车间/产线/设备 → 定位并 45°俯视 ────────────────────────
const sInput = document.getElementById('search-input');
const sRes = document.getElementById('search-results');
function searchIndex() {
  const items = env.buildings.map((b) => ({ label: b.userData.name || b.userData.assetCode, id: b.userData.assetCode, kind: '建筑/车间', object: b }));
  Schema.instanceMap.forEach((meta, instId) => items.push({ label: meta.deviceId, id: meta.deviceId, kind: '设备', instanceId: instId, type: meta.type }));
  return items;
}
sInput?.addEventListener('input', () => {
  const q = sInput.value.trim().toLowerCase();
  if (!q) { sRes.innerHTML = ''; return; }
  const hits = searchIndex().filter((it) => String(it.label).toLowerCase().includes(q) || String(it.id).toLowerCase().includes(q)).slice(0, 8);
  sRes.innerHTML = hits.map((h, i) => `<div class="sb-item" data-i="${i}"><b>${h.label}</b><span>${h.kind}</span></div>`).join('');
  [...sRes.children].forEach((el, i) => {
    el.onclick = () => {
      const h = hits[i]; sInput.value = h.label; sRes.innerHTML = '';
      if (h.object) handlePick({ kind: 'building', name: h.label, deviceId: h.id, object: h.object });
      else handlePick({ kind: 'device', name: h.label, deviceId: h.id, type: h.type, instanceId: h.instanceId });
    };
  });
});

// 园区总览 + 实时告警
initOverview();

// 园区地图定位 (Leaflet+OSM)；点选基地 → 回到该园区三维鸟瞰图
initMap({
  onEnterBase: () => {
    handlePick(null);
    fitCameraToBox(camera, controls, new THREE.Box3().setFromObject(env.group));
  },
});

// ── stats-gl 帧率覆盖层 (trackGPU=false 以避免部分浏览器 WebGPU 计时查询异常) ──
let stats = null;
try {
  stats = new Stats({ trackGPU: false });
  stats.init(renderer);
  stats.dom.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:20;';
  document.body.appendChild(stats.dom);
} catch (e) {
  console.warn('[stats] init failed, skip overlay:', e.message);
}

const fpsEl = document.getElementById('stat-fps');
const drawEl = document.getElementById('stat-draw');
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
new ResizeObserver(resize).observe(stageEl);
resize();

// 层级联动：宏观(L1/L2)隐藏海量设备碎块，下钻(L3/L4)才显示，宏观视图更干净
function handleLevel(level) {
  const showDevices = level === 'floor' || level === 'asset';
  if (env.batched) env.batched.visible = showDevices;
}
initLayout({ onResize: resize, onLevel: handleLevel });

// ── 主循环 (WebGPU 用 setAnimationLoop，内部处理 async) ─────────────────────
renderer.render(scene, camera); // 显式首帧，确保即使 rAF 异常也有画面

renderer.setAnimationLoop(() => {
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
  renderer.render(scene, camera);

  // 先更新 FPS 读数(不依赖 stats，避免 stats 异常影响显示)
  frames += 1;
  const now = performance.now();
  if (now - fpsT > 500) {
    fpsEl.textContent = String(Math.round((frames * 1000) / (now - fpsT)));
    const info = renderer.info?.render;
    drawEl.textContent = String(info?.drawCalls ?? info?.calls ?? '--');
    frames = 0;
    fpsT = now;
  }

  if (stats) { try { stats.update(); } catch { /* 忽略 stats 异常 */ } }
});

// ── DEV 调试句柄 (仅开发模式，便于运行时验证与手动调试) ─────────────────────
if (import.meta.env.DEV) {
  window.__twin = {
    renderer, scene, camera, controls, level1, level4, labelPanel,
    applyAssetTree, applyCadImage, getEnv: () => env,
    counts: () => ({
      buildings: level1.buildings.length,
      instances: level4.count,
      instanceMap: FactoryCoreSchema.instanceMap.size,
      drawCalls: renderer.info.render.drawCalls,
      fps: Number(document.getElementById('stat-fps').textContent) || 0,
      backend: document.getElementById('stat-backend').textContent,
    }),
  };
}
