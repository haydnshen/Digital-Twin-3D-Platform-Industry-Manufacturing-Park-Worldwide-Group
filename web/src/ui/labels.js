// 三维锚点 → HTML 标签：按优先级贪心避让，放不下的低优先级标签隐藏。
import * as THREE from 'three/webgpu';

const v = new THREE.Vector3();

export function createLabelLayer({ host, onPick }) {
  let items = [];
  const nodes = new Map();
  host.addEventListener('click', (e) => {
    const el = e.target.closest('[data-label]');
    if (el) onPick(el.dataset.label);
  });

  return {
    // list: [{ id, anchor:Vector3, html, cls, priority, required, dir?:'up'|'down'|'left'|'right' }]
    set(list) {
      const keep = new Set(list.map((i) => i.id));
      nodes.forEach((node, id) => {
        if (keep.has(id)) return;
        node.el.remove();
        node.stem.remove();
        nodes.delete(id);
      });
      items = [...list].sort((a, b) => b.priority - a.priority);
      for (const item of items) {
        let node = nodes.get(item.id);
        if (!node) {
          const el = document.createElement('button');
          el.type = 'button';
          el.dataset.label = item.id;
          const stem = document.createElement('i');
          stem.className = 'label-stem';
          host.append(stem, el);
          node = { el, stem, html: '', cls: '' };
          nodes.set(item.id, node);
        }
        if (node.html !== item.html || node.cls !== item.cls) {
          node.el.innerHTML = item.html;
          node.el.className = `label3d ${item.cls || ''}`;
          node.html = item.html;
          node.cls = item.cls;
          node.size = null;
        }
      }
    },
    update(camera, size, free) {
      const placed = [];
      const right = free.left + free.width;
      const bottom = free.top + free.height;
      const overlaps = (r) => placed.some((p) => r.x < p.x + p.w + 4 && r.x + r.w + 4 > p.x && r.y < p.y + p.h + 4 && r.y + r.h + 4 > p.y);
      camera.updateMatrixWorld();
      for (const item of items) {
        const node = nodes.get(item.id);
        v.copy(item.anchor).project(camera);
        const ax = ((v.x + 1) / 2) * size.w;
        const ay = ((1 - v.y) / 2) * size.h;
        let visible = v.z < 1 && ax > free.left - 40 && ax < right + 40 && ay > free.top - 20 && ay < bottom + 40;
        let spot = null;
        if (visible) {
          node.size ||= { w: node.el.offsetWidth, h: node.el.offsetHeight };
          const { w, h } = node.size;
          const clampX = (x) => Math.max(free.left + 2, Math.min(right - w - 2, x));
          const clampY = (y) => Math.max(free.top + 2, Math.min(bottom - h - 2, y));
          const steps = item.required ? 7 : 2;
          search: for (let k = 0; k < steps; k += 1) {
            const around = {
              up: [-w / 2, -h - 14 - k * (h + 5)],
              down: [-w / 2, 14 + k * (h + 5)],
              right: [16 + k * 20, -h / 2 - k * 12],
              left: [-w - 16 - k * 20, -h / 2 - k * 12],
            };
            // 指定了朝向的标签优先排在那一侧(同排设备排成整齐的两行)
            const order = item.dir ? [item.dir, ...Object.keys(around).filter((d) => d !== item.dir)] : Object.keys(around);
            for (const [dx, dy] of order.map((d) => around[d])) {
              const r = { x: clampX(ax + dx), y: clampY(ay + dy), w, h };
              if (!overlaps(r)) { spot = r; break search; }
            }
          }
          if (!spot && item.required) spot = { x: clampX(ax - w / 2), y: clampY(ay - h - 14), w, h };
          visible = !!spot;
        }
        node.el.style.visibility = visible ? 'visible' : 'hidden';
        node.stem.style.visibility = 'hidden';
        if (!visible) continue;
        placed.push(spot);
        node.el.style.transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`;
        // 引线：从锚点连到标签最近边
        const tx = Math.max(spot.x + 6, Math.min(spot.x + spot.w - 6, ax));
        const ty = ay < spot.y ? spot.y : ay > spot.y + spot.h ? spot.y + spot.h : ay;
        const len = Math.hypot(tx - ax, ty - ay);
        if (len > 3) {
          node.stem.style.visibility = 'visible';
          node.stem.style.width = `${len}px`;
          node.stem.style.transform = `translate(${ax}px, ${ay}px) rotate(${Math.atan2(ty - ay, tx - ax)}rad)`;
        }
      }
    },
    clear() { this.set([]); },
  };
}
