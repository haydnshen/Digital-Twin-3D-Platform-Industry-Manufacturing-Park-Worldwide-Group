import * as THREE from 'three/webgpu';
import { createModelLoader } from '../three-utils/model-loader.js';

// 站房弹窗里的小型模型预览(仅在后端登记了模型文件时才加载本模块)。
export function createStationModelPreview(root) {
  let renderer = null;
  let scene = null;
  let camera = null;
  let model = null;
  let raf = 0;

  async function ensureRenderer() {
    if (renderer) return;
    renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true, forceWebGL: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    root.prepend(renderer.domElement);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
    camera.position.set(5.5, 4.2, 6.8);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x1f2937, 1.8));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(5, 8, 6);
    scene.add(key);
    await renderer.init();
  }

  function showFallback() {
    cancelAnimationFrame(raf);
    model?.traverse?.((o) => {
      o.geometry?.dispose?.();
      [].concat(o.material || []).forEach((m) => m.dispose?.());
    });
    renderer?.dispose();
    renderer?.domElement.remove();
    renderer = null;
    model = null;
    root.hidden = true;
  }

  function animate() {
    if (!renderer || !root.isConnected) return;
    const w = root.clientWidth || 240;
    const h = Math.max(160, root.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    model.rotation.y += 0.006;
    renderer.render(scene, camera);
    raf = requestAnimationFrame(animate);
  }

  async function show(modelRef) {
    try {
      await ensureRenderer();
      if (!renderer) return;
      const url = /^https?:\/\//i.test(modelRef) || modelRef.startsWith('/') ? modelRef : `/${modelRef}`;
      const { scene: loaded } = await createModelLoader(renderer).load(url);
      if (!renderer) return;
      const box = new THREE.Box3().setFromObject(loaded);
      const size = box.getSize(new THREE.Vector3());
      loaded.position.sub(box.getCenter(new THREE.Vector3()));
      model = new THREE.Group();
      model.add(loaded);
      model.scale.setScalar(4 / Math.max(size.x, size.y, size.z, 1));
      scene.add(model);
      animate();
    } catch {
      showFallback();
    }
  }

  return { show, showFallback };
}
