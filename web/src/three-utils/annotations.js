import * as THREE from 'three';

// 3D 标注批注：在场景中放置 HTML 标签
export function createAnnotationManager({ container, camera, scene }) {
  const labels = [];

  function add({ id, text, position, color = '#f2c66d', onClick }) {
    const el = document.createElement('div');
    el.className = 'scene-annotation';
    el.style.cssText = `position:absolute;padding:4px 8px;border-radius:4px;background:${color};color:#00131a;font-size:12px;pointer-events:auto;transform:translate(-50%,-100%);white-space:nowrap;`;
    el.textContent = text;
    el.dataset.annotationId = id;
    if (onClick) el.addEventListener('click', onClick);
    container.appendChild(el);
    labels.push({ id, el, position: new THREE.Vector3(position.x, position.y, position.z) });
    update();
    return el;
  }

  function remove(id) {
    const idx = labels.findIndex((l) => l.id === id);
    if (idx >= 0) {
      labels[idx].el.remove();
      labels.splice(idx, 1);
    }
  }

  function clear() {
    labels.forEach((l) => l.el.remove());
    labels.length = 0;
  }

  function update() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    labels.forEach((l) => {
      const p = l.position.clone().project(camera);
      const x = (p.x * 0.5 + 0.5) * width;
      const y = (-(p.y * 0.5) + 0.5) * height;
      const visible = p.z < 1 && p.z > -1;
      l.el.style.left = `${x}px`;
      l.el.style.top = `${y}px`;
      l.el.style.display = visible ? 'block' : 'none';
    });
  }

  return { add, remove, clear, update, get labels() { return labels; } };
}
