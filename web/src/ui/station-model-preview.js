import * as THREE from 'three';
import { createModelLoader, createPlaceholder } from '../three-utils/model-loader.js';

export function createStationModelPreview() {
  const root = document.querySelector('.station-model');
  const room = document.querySelector('.station-room');
  let renderer = null;
  let scene = null;
  let camera = null;
  let model = null;
  let raf = 0;
  let token = 0;
  let loaderPromise = null;

  function ensureRenderer() {
    if (!root || renderer) return;
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.className = 'station-preview-canvas';
    root.prepend(renderer.domElement);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
    camera.position.set(5.5, 4.2, 6.8);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x1f2937, 1.8));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(5, 8, 6);
    scene.add(key);
  }

  function clearModel() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (!model) return;
    scene?.remove(model);
    model.traverse?.((o) => {
      o.geometry?.dispose?.();
      if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
      else o.material?.dispose?.();
    });
    model = null;
  }

  function showFallback() {
    clearModel();
    root?.classList.remove('has-model-preview');
    if (room) room.hidden = false;
  }

  async function show(modelRef) {
    const current = ++token;
    if (!modelRef) {
      showPlaceholder();
      return;
    }
    ensureRenderer();
    if (!renderer || !scene || !camera) { showFallback(); return; }
    try {
      const loader = createModelLoader(renderer);
      const { scene: loaded, isPlaceholder } = await loader.load(normalizeModelUrl(modelRef));
      if (current !== token) return;
      clearModel();
      model = loaded;
      model.name = 'station-preview-model';
      if (isPlaceholder) fitModel(model);
      else fitModel(model);
      scene.add(model);
      root?.classList.toggle('has-model-preview', !isPlaceholder);
      if (room) room.hidden = true;
      animate();
    } catch {
      if (current === token) showFallback();
    }
  }

  function showPlaceholder() {
    ensureRenderer();
    if (!renderer || !scene || !camera) { showFallback(); return; }
    clearModel();
    model = createPlaceholder({ note: '未关联模型文件' });
    fitModel(model);
    scene.add(model);
    root?.classList.add('has-model-preview');
    if (room) room.hidden = true;
    animate();
  }

  function fitModel(object) {
    const box = new THREE.Box3().setFromObject(object);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const scale = 4 / Math.max(size.x, size.y, size.z, 1);
    object.position.sub(center);
    object.scale.setScalar(scale);
  }

  function animate() {
    if (!renderer || !scene || !camera || !root?.isConnected) return;
    const w = root.clientWidth || 240;
    const h = Math.max(160, root.clientHeight - 24);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (model) model.rotation.y += 0.006;
    renderer.render(scene, camera);
    raf = requestAnimationFrame(animate);
  }

  return { show, showFallback };
}

async function getLoader() {
  if (!loaderPromise) {
    loaderPromise = import('three/examples/jsm/loaders/GLTFLoader.js')
      .then(({ GLTFLoader }) => new GLTFLoader());
  }
  return loaderPromise;
}

function normalizeModelUrl(ref) {
  if (/^https?:\/\//i.test(ref) || ref.startsWith('/')) return ref;
  return `/${String(ref).replace(/^\/+/, '')}`;
}
