import * as THREE from 'three/webgpu';
import { mix, screenUV, smoothstep, uniform } from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 天空渐变背景(屏幕空间)，雾色与地平线一致。
export function createSkyScene({ top, horizon, fog = true }) {
  const scene = new THREE.Scene();
  const topColor = uniform(new THREE.Color(top));
  const horizonColor = uniform(new THREE.Color(horizon));
  scene.backgroundNode = mix(topColor, horizonColor, smoothstep(0.0, 0.7, screenUV.y));
  if (fog) scene.fog = new THREE.Fog(horizon, 2000, 9000);
  scene.userData.setSky = (t, h) => {
    topColor.value.setHex(t);
    horizonColor.value.setHex(h);
    scene.fog?.color.setHex(h);
  };
  return scene;
}

export function createCamera() {
  return new THREE.PerspectiveCamera(40, 1, 5, 60000);
}

export function createControls(camera, dom) {
  const controls = new OrbitControls(camera, dom);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.zoomToCursor = true;
  controls.screenSpacePanning = false;
  controls.minPolarAngle = 0.02;
  controls.maxPolarAngle = 1.42;
  return controls;
}
