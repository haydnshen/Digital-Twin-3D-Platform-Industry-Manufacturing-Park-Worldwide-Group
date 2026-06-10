import './ui/layout.css';
import * as THREE from 'three';
import Stats from 'stats-gl';
import { createRenderer } from './core/renderer.js';
import { createScene, createControls } from './core/scene.js';
import { initLayout } from './ui/layout.js';
import { buildLevel1Env, fitCameraToBox } from './levels/level1-env.js';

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

// ── stats-gl 帧率/显存覆盖层 ────────────────────────────────────────────────
const stats = new Stats({ trackGPU: true });
stats.init(renderer);
stats.dom.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:20;';
document.body.appendChild(stats.dom);

const fpsEl = document.getElementById('stat-fps');
const drawEl = document.getElementById('stat-draw');
let frames = 0;
let fpsT = performance.now();

// ── ResizeObserver：中屏容器尺寸变化(含左右栏折叠)→更新相机与渲染尺寸 ──────
function resize() {
  const w = stageEl.clientWidth;
  const h = stageEl.clientHeight;
  if (!w || !h) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}
new ResizeObserver(resize).observe(stageEl);
resize();

initLayout({ onResize: resize });

// ── 主循环 (WebGPU 用 setAnimationLoop，内部处理 async) ─────────────────────
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
  stats.update();

  frames += 1;
  const now = performance.now();
  if (now - fpsT > 500) {
    fpsEl.textContent = String(Math.round((frames * 1000) / (now - fpsT)));
    const info = renderer.info?.render;
    drawEl.textContent = String(info?.drawCalls ?? info?.calls ?? '--');
    frames = 0;
    fpsT = now;
  }
});
