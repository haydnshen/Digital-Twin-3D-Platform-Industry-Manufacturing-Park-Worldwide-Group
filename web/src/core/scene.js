import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 暗色工业场景 + 灯光 + 自适应相机。
export function createScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x071013);
  // 雾范围必须与场景尺度/相机距离匹配，否则远端雾色盖住整个园区(黑屏)。
  // 园区约数百单位、相机可达数百~千单位，故远端放到 4000。
  scene.fog = new THREE.Fog(0x071013, 800, 4000);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
  camera.position.set(70, 54, 84);

  scene.add(new THREE.HemisphereLight(0xdffbff, 0x0c1a1e, 1.3));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(80, 110, 50);
  scene.add(key);
  const top = new THREE.PointLight(0x9fe9ef, 0.5);
  top.position.set(0, 90, 0);
  scene.add(top);

  return { scene, camera };
}

export function createControls(camera, dom) {
  const controls = new OrbitControls(camera, dom);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enableZoom = true;            // 滚轮缩放
  controls.zoomToCursor = true;          // 朝光标缩放，体验更顺
  controls.enableRotate = true;
  controls.enablePan = true;
  controls.minDistance = 2;              // 放开缩放范围(原 6~320 太窄)
  controls.maxDistance = 4000;
  controls.maxPolarAngle = Math.PI;      // 360° 自由旋转(含俯视/仰视)
  controls.target.set(0, 4, 0);
  controls.update();
  return controls;
}
