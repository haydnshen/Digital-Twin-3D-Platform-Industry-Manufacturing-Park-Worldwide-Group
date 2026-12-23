import { WebGPURenderer } from 'three/webgpu';

// WebGPU 优先；不可用时降级到 WebGL2 后端(仍保留 TSL/Node 材质)。?webgl=1 强制回退。
// 不开阴影；像素比封顶：手机 1.25，其他 1.5。
async function detectWebGPU() {
  try {
    return !!(await navigator.gpu?.requestAdapter());
  } catch {
    return false;
  }
}

export async function createRenderer(canvas, { forceWebGL = false } = {}) {
  const phone = window.matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600;
  const make = async (webgl) => {
    const r = new WebGPURenderer({ canvas, antialias: true, alpha: false, forceWebGL: webgl });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, phone ? 1.25 : 1.5));
    await r.init();
    return r;
  };
  const useWebGPU = !forceWebGL && await detectWebGPU();
  let renderer;
  if (useWebGPU) {
    try {
      renderer = await make(false);
    } catch (err) {
      console.warn('[renderer] WebGPU init failed, falling back to WebGL2:', err?.message || err);
    }
  }
  renderer ||= await make(true);
  return { renderer, backend: renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL2' };
}
