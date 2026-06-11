import './ui/layout.css';
import * as THREE from 'three';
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

// ── Stage 3+5 · 拾取 → 选中卡片 + 标签面板 + 厂房X-Ray ──────────────────────
setupPicking({
  renderer,
  camera,
  getTargets: () => ({ batched: env.batched, buildings: env.buildings }),
  onPick: (sel) => {
    if (!sel) { selectedCard.innerHTML = '<span>未选中对象</span>'; labelPanel.onSelect(null); return; }
    selectedCard.innerHTML = `<strong>${sel.name}</strong><br><span>ID: ${sel.deviceId || '--'} · ${sel.type || sel.kind}</span>`;
    labelPanel.onSelect(sel);
    if (sel.kind === 'building' && sel.object) toggleBuildingXray(sel.object);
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
  controls.update();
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
