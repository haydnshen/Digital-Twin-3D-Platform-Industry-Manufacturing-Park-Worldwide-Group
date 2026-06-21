import * as THREE from 'three';
import { fetchProcessPointTags } from '../data/data-client.js';

// 3D 实时测点标签：悬浮在设备/管线上方，显示当前数值与状态。
export function createPointTagManager({ scene, camera }) {
  const group = new THREE.Group();
  group.name = 'point-tags-overlay';
  scene.add(group);
  let tags = [];
  let visible = false;

  function makeSprite({ name, value, unit, status }) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const w = 192;
    const h = 72;
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = status === 'ALARM' ? 'rgba(244,63,94,.92)' : (status === 'WARN' ? 'rgba(245,158,11,.92)' : 'rgba(20,22,27,.92)');
    ctx.strokeStyle = status === 'ALARM' ? '#f43f5e' : (status === 'WARN' ? '#f59e0b' : '#4ade80');
    ctx.lineWidth = 2;
    roundRect(ctx, 2, 2, w - 4, h - 4, 8);
    ctx.fill();
    ctx.stroke();
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.fillText(name, w / 2, 26);
    ctx.font = '22px monospace';
    ctx.fillText(`${value}${unit ? ' ' + unit : ''}`, w / 2, 54);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(12, 4.5, 1);
    return sprite;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  async function load(siteCode) {
    clear();
    const res = await fetchProcessPointTags({ siteCode, limit: 100 });
    tags = (res.items || []).slice(0, 60);
    tags.forEach((tag) => {
      const loc = tag.location || {};
      const pos = new THREE.Vector3(loc.x || 0, loc.y || 8, loc.z || 0);
      const sprite = makeSprite(tag);
      sprite.position.copy(pos);
      sprite.userData = { tag };
      group.add(sprite);
    });
    group.visible = visible;
  }

  function clear() {
    while (group.children.length) {
      const c = group.children[0];
      c.material?.map?.dispose();
      c.material?.dispose();
      group.remove(c);
    }
  }

  function toggle(show) {
    if (show === undefined) visible = !visible;
    else visible = !!show;
    group.visible = visible;
    return visible;
  }

  function update() {
    group.children.forEach((sprite) => {
      const d = sprite.position.distanceTo(camera.position);
      const s = Math.max(6, Math.min(18, d * 0.08));
      sprite.scale.set(s * 2.67, s, 1);
    });
  }

  return { load, toggle, clear, update, get visible() { return visible; } };
}
