import * as THREE from 'three/webgpu';
import { createModelLoader } from '../three-utils/model-loader.js';

function disposeModel(root) {
  root?.traverse((o) => {
    o.geometry?.dispose?.();
    [].concat(o.material || []).forEach((m) => {
      Object.values(m).forEach((v) => v?.isTexture && v.dispose());
      m.dispose?.();
    });
  });
}

// 站房模型小预览(访客弹窗与管理员上传共用，按需加载)。
// show() 成功返回 { size, triangles }，失败返回 null 且不留下任何画面。
export function createStationModelPreview(root) {
  let renderer = null;
  let model = null;
  let raf = 0;
  let disposed = false;

  function dispose() {
    disposed = true;
    cancelAnimationFrame(raf);
    disposeModel(model);
    model = null;
    renderer?.dispose();
    renderer?.domElement.remove();
    renderer = null;
  }

  async function show(ref) {
    let loaded = null;
    try {
      const gl = new THREE.WebGPURenderer({ antialias: true, alpha: true, forceWebGL: true });
      gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      await gl.init();
      if (disposed) { gl.dispose(); return null; }
      renderer = gl;
      const url = /^(https?:|blob:|\/)/i.test(ref) ? ref : `/${ref}`;
      loaded = (await createModelLoader(gl).load(url, { normalize: false, addPlaceholderIfMissing: false })).scene;
      const box = new THREE.Box3().setFromObject(loaded);
      const size = box.getSize(new THREE.Vector3());
      const max = Math.max(size.x, size.y, size.z);
      if (!Number.isFinite(max) || max <= 0) throw new Error('empty model');
      if (disposed) { disposeModel(loaded); return null; }
      let triangles = 0;
      loaded.traverse((o) => {
        const g = o.isMesh && o.geometry;
        if (g) triangles += ((g.index || g.attributes.position)?.count || 0) / 3 * (o.isInstancedMesh ? o.count : 1);
      });

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
      camera.position.set(4.4, 3.3, 5.4);
      camera.lookAt(0, 0, 0);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x1f2937, 1.8));
      const key = new THREE.DirectionalLight(0xffffff, 2.4);
      key.position.set(5, 8, 6);
      scene.add(key);
      loaded.position.sub(box.getCenter(new THREE.Vector3()));
      model = new THREE.Group();
      model.add(loaded);
      model.scale.setScalar(4 / max);
      scene.add(model);
      root.prepend(gl.domElement);
      const frame = () => {
        if (disposed || !root.isConnected) return;
        const w = root.clientWidth || 240;
        const h = Math.max(160, root.clientHeight);
        gl.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        model.rotation.y += 0.006;
        gl.render(scene, camera);
        raf = requestAnimationFrame(frame);
      };
      frame();
      return { size, triangles: Math.round(triangles) };
    } catch {
      if (!model) disposeModel(loaded);
      dispose();
      return null;
    }
  }

  return { show, dispose };
}
