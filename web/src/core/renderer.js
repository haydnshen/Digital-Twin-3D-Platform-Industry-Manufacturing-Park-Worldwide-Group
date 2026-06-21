import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';

// 渲染内核：WebGPU 优先；不可用时(手机/微信内置/旧 WebView) 自动降级 WebGL2 后端 (SPEC B0)。
// 关键点：降级时仍用 WebGPURenderer({ forceWebGL:true }) —— 走 WebGL2 后端但保留 TSL/Node 系统，
// 故 MeshStandardNodeMaterial / X-Ray 等 Node 材质、灯光、阴影都能平稳编译运行，不在手机端崩溃。
// ?webgl=1 可强制回退(联调测试用)。await renderer.init() 完成后才允许首帧。

// 探测当前环境是否「真正」可用 WebGPU：navigator.gpu 存在 且能成功取到 adapter
// (部分内核 navigator.gpu 在但 requestAdapter 失败/返回 null，仍需降级)
async function detectWebGPU() {
  try {
    if (typeof navigator === 'undefined' || !navigator.gpu) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return !!adapter;
  } catch {
    return false;
  }
}

function configure(r) {
  r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  r.setClearColor(0x14161b, 1);
  // 电影级色调映射 + 柔和阴影 (最佳实践观感，WebGL2 后端同样支持)
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 0.92;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  return r;
}

export async function createRenderer(canvas, { forceWebGL = false } = {}) {
  // 1) 运行时检测 WebGPU；?webgl=1 或检测失败 → forceWebGL 强制 WebGL2 后端
  const useWebGPU = !forceWebGL && await detectWebGPU();
  let renderer;
  try {
    renderer = configure(new WebGPURenderer({ canvas, antialias: true, alpha: false, forceWebGL: !useWebGPU }));
    await renderer.init();
  } catch (err) {
    // 2) 极端内核：即便检测通过、init 仍抛错 → 兜底再试一次强制 WebGL2，避免顶层 await 崩溃致白屏
    console.warn(`[renderer] init failed (useWebGPU=${useWebGPU}), fallback to WebGL2 backend:`, err?.message || err);
    try { renderer?.dispose?.(); } catch {}
    renderer = configure(new WebGPURenderer({ canvas, antialias: true, alpha: false, forceWebGL: true }));
    await renderer.init();
  }

  const isWebGPU = !!(renderer.backend && renderer.backend.isWebGPUBackend);
  const backend = isWebGPU ? 'WebGPU' : 'WebGL2';
  console.log(`[renderer] active backend = ${backend}`);
  return { renderer, backend };
}
