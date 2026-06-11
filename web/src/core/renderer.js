import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';

// 渲染内核：WebGPU 优先，自动回退 WebGL2 (SPEC B0)。
// await renderer.init() 完成后才允许首帧。?webgl=1 可强制回退测试。
export async function createRenderer(canvas, { forceWebGL = false } = {}) {
  const renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  // 电影级色调映射 + 柔和阴影 (最佳实践观感)
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  await renderer.init();

  const isWebGPU = !!(renderer.backend && renderer.backend.isWebGPUBackend);
  const backend = isWebGPU ? 'WebGPU' : 'WebGL2';
  console.log(`[renderer] active backend = ${backend}`);
  return { renderer, backend };
}
