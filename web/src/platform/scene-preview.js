import * as THREE from 'three';

/**
 * 在卡片容器内渲染一个轻量化的基地三维预览（仅建筑白模 + 状态色）。
 * 用于“园区三维运行态”等场景卡片，切换基地时会自动重建。
 */
export function renderScenePreview(container, site, sceneData) {
  if (!container || !sceneData?.buildings?.length) return;

  // 清理上一次渲染器，避免 WebGL context 泄漏
  if (container._previewRenderer) {
    try { container._previewRenderer.dispose(); } catch {}
    container._previewRenderer = null;
  }
  container.innerHTML = '';

  const width = Math.max(120, container.clientWidth || 300);
  const height = Math.max(80, container.clientHeight || 200);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  container.appendChild(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setSize(width, height, false);
  renderer.setPixelRatio(dpr);
  container._previewRenderer = renderer;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0c0f);

  // 计算包围盒
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxY = 0;
  sceneData.buildings.forEach((b) => {
    const [, , x, z, w, d, h] = b;
    minX = Math.min(minX, x - w / 2); maxX = Math.max(maxX, x + w / 2);
    minZ = Math.min(minZ, z - d / 2); maxZ = Math.max(maxZ, z + d / 2);
    maxY = Math.max(maxY, h);
  });
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  const size = Math.max(maxX - minX, maxZ - minZ, 1);

  // 摄像机
  const camera = new THREE.PerspectiveCamera(35, width / height, 1, size * 8);
  const dist = size * 1.4;
  camera.position.set(centerX + dist * 0.9, dist * 0.7, centerZ + dist * 0.6);
  camera.lookAt(centerX, 0, centerZ);

  // 灯光
  const ambient = new THREE.AmbientLight(0xffffff, 0.55);
  scene.add(ambient);
  const dir = new THREE.DirectionalLight(0xffffff, 0.85);
  dir.position.set(centerX + size, size * 1.5, centerZ + size);
  scene.add(dir);

  // 地面
  const groundGeo = new THREE.PlaneGeometry(size * 1.3, size * 1.3);
  const groundMat = new THREE.MeshBasicMaterial({ color: 0x11131a, side: THREE.DoubleSide });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(centerX, -0.5, centerZ);
  scene.add(ground);

  // 建筑群
  const group = new THREE.Group();
  const runtime = site?.state || 'normal';
  const stateColor = runtime === 'warn' ? 0xd97706 : runtime === 'alarm' ? 0xef4444 : 0x60a5fa;
  sceneData.buildings.forEach((b, idx) => {
    const [, name, x, z, w, d, h] = b;
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat = new THREE.MeshLambertMaterial({
      color: idx % 5 === 0 ? stateColor : 0xd1d5db,
      transparent: true,
      opacity: 0.92,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, h / 2, z);
    group.add(mesh);
  });
  scene.add(group);

  renderer.render(scene, camera);

  // 缓慢旋转一圈后停止，避免持续占用 GPU
  let angle = 0;
  const rafId = requestAnimationFrame(function spin() {
    angle += 0.003;
    if (angle < Math.PI * 2) {
      const cx = centerX + Math.cos(angle) * dist * 0.9;
      const cz = centerZ + Math.sin(angle) * dist * 0.9;
      camera.position.set(cx, dist * 0.7, cz);
      camera.lookAt(centerX, 0, centerZ);
      renderer.render(scene, camera);
      requestAnimationFrame(spin);
    }
  });

  // 清理钩子
  container._previewCleanup = () => {
    cancelAnimationFrame(rafId);
    renderer.dispose();
    groundGeo.dispose(); groundMat.dispose();
    group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  };
}
