import * as THREE from 'three/webgpu';

// 区分「点击」与「拖拽旋转/双指缩放」，点击时回调归一化设备坐标。
export function setupPicking(canvas, onTap) {
  const pointer = new THREE.Vector2();
  let down = null;
  let fingers = 0;
  canvas.addEventListener('pointerdown', (e) => {
    fingers = e.isPrimary ? 1 : fingers + 1;
    down = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  });
  canvas.addEventListener('pointerup', (e) => {
    const slack = e.pointerType === 'touch' ? 14 : 6;
    if (!down || fingers > 1 || Math.hypot(e.clientX - down.x, e.clientY - down.y) > slack) return;
    down = null;
    const rect = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    onTap(pointer);
  });
}
