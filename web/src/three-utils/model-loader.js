import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// 统一模型加载器：支持 glTF/glb（含 Draco/KTX2）、自动处理坐标归一化与 LOD 占位。
// 真实精模路径未配置时返回占位几何体，并在 metadata.note 中标识。
// 解码器/转码器路径遵循 Vite base(本项目 base:'./')，外网子路径部署也能正确拉取
const BASE = import.meta.env.BASE_URL || './';
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath(`${BASE}vendor/draco/`);

let ktx2Loader = null;

export function createModelLoader(renderer) {
  const loader = new GLTFLoader();
  loader.setDRACOLoader(dracoLoader);
  loader.setMeshoptDecoder(MeshoptDecoder);
  if (renderer) {
    ktx2Loader = new KTX2Loader();
    ktx2Loader.setTranscoderPath(`${BASE}vendor/basis/`);
    ktx2Loader.detectSupport(renderer);
    loader.setKTX2Loader(ktx2Loader);
  }

  function load(url, { normalize = true, addPlaceholderIfMissing = true } = {}) {
    return new Promise((resolve, reject) => {
      if (!url) {
        if (addPlaceholderIfMissing) return resolve({ scene: createPlaceholder({ note: '未提供模型 URL' }), isPlaceholder: true });
        return reject(new Error('model url required'));
      }
      loader.load(
        url,
        (gltf) => {
          const scene = gltf.scene || gltf.scenes[0];
          if (normalize) normalizeScene(scene);
          resolve({ scene, isPlaceholder: false, animations: gltf.animations });
        },
        undefined,
        (err) => {
          console.warn('[model-loader] load failed:', err?.message || err);
          if (addPlaceholderIfMissing) resolve({ scene: createPlaceholder({ note: `加载失败: ${err?.message || url}` }), isPlaceholder: true });
          else reject(err);
        },
      );
    });
  }

  return { load, createPlaceholder };
}

function normalizeScene(scene) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const scale = 1 / maxDim;
  scene.position.sub(center.multiplyScalar(scale));
  scene.scale.setScalar(scale);
  scene.updateMatrixWorld(true);
}

export function createPlaceholder({ color = 0x4ade80, note = '占位模型' } = {}) {
  const group = new THREE.Group();
  group.name = 'placeholder-model';
  group.userData.placeholderNote = note;
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color, wireframe: true, transparent: true, opacity: 0.5 }),
  );
  box.position.y = 0.5;
  group.add(box);
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(1.2, 0.3),
    new THREE.MeshBasicMaterial({ color: 0x00131a, transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
  );
  label.position.y = 1.3;
  group.add(label);
  return group;
}

// LOD 骨架：根据距离切换高/中/低/占位模型
export function createLodController(camera, { high, medium, low, placeholder } = {}) {
  const lod = new THREE.LOD();
  if (high) lod.addLevel(high, 0);
  if (medium) lod.addLevel(medium, 60);
  if (low) lod.addLevel(low, 180);
  if (placeholder) lod.addLevel(placeholder, 400);
  return lod;
}
