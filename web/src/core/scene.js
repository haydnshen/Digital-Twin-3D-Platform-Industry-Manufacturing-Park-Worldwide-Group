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

  // 专业布光：半球环境光 + 主光(投影) + 冷色补光
  scene.add(new THREE.HemisphereLight(0xbfe6ee, 0x0c1a20, 1.35));
  const key = new THREE.DirectionalLight(0xeaf6ff, 1.55);   // 柔化主光，顶部不过曝
  key.position.set(180, 260, 120);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  const sc = key.shadow.camera;
  sc.near = 10; sc.far = 1400; sc.left = -500; sc.right = 500; sc.top = 500; sc.bottom = -500;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x63e3eb, 0.35);
  fill.position.set(-160, 80, -120);
  scene.add(fill);

  // 地面(接收阴影)，深色微反差，承托白模
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(4000, 4000),
    new THREE.MeshStandardMaterial({ color: 0x0a171b, roughness: 0.95, metalness: 0.0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  ground.name = 'ground';
  scene.add(ground);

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
