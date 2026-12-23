// 相机取景与飞行：按「可见空白区」(扣除顶栏/侧栏/底部条)框选目标，时间驱动补间。
import * as THREE from 'three/webgpu';

const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const UP = new THREE.Vector3(0, 1, 0);

export function createCameraRig({ camera, controls, invalidate }) {
  let size = { w: 1, h: 1 };
  let free = { left: 0, top: 0, width: 1, height: 1 };
  const offset = { x: 0, y: 0 };
  let tween = null;
  let last = null; // 最近一次取景请求，尺寸变化时重放

  const targetOffset = () => ({ x: size.w / 2 - (free.left + free.width / 2), y: size.h / 2 - (free.top + free.height / 2) });
  function applyOffset() {
    camera.setViewOffset(size.w, size.h, offset.x, offset.y, size.w, size.h);
  }

  // 视线方向固定时，包围盒 8 个角点全部落入空白区所需的最小距离
  function solve(box, azimuth, polar, margin) {
    const target = box.getCenter(new THREE.Vector3());
    const dir = new THREE.Vector3().setFromSphericalCoords(1, polar, azimuth);
    const right = new THREE.Vector3().crossVectors(UP, dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right);
    const tanV = Math.tan((camera.fov * Math.PI) / 360);
    const tanH = tanV * (size.w / size.h);
    const fx = Math.max(0.2, (free.width / size.w) * (1 - margin));
    const fy = Math.max(0.2, (free.height / size.h) * (1 - margin));
    let distance = 1;
    const rel = new THREE.Vector3();
    for (let i = 0; i < 8; i += 1) {
      rel.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(target);
      const depth = rel.dot(dir);
      distance = Math.max(distance, depth + Math.abs(rel.dot(right)) / (tanH * fx), depth + Math.abs(rel.dot(up)) / (tanV * fy));
    }
    return { target, distance, azimuth, polar };
  }

  function place(target, distance, azimuth, polar) {
    controls.target.copy(target);
    camera.position.setFromSphericalCoords(distance, polar, azimuth).add(target);
    camera.lookAt(target);
  }

  function current() {
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    return { target: controls.target.clone(), distance: s.radius, azimuth: s.theta, polar: s.phi };
  }

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  function go(goal, ms) {
    tween?.resolve();
    tween = null;
    if (ms <= 0 || still.matches) {
      place(goal.target, goal.distance, goal.azimuth, goal.polar);
      Object.assign(offset, targetOffset());
      applyOffset();
      controls.update();
      invalidate();
      return Promise.resolve();
    }
    const from = current();
    let delta = goal.azimuth - from.azimuth;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    invalidate();
    return new Promise((resolve) => {
      tween = { from, goal, delta, ms, start: performance.now(), fromOffset: { ...offset }, resolve };
    });
  }

  return {
    get size() { return size; },
    get free() { return free; },
    get busy() { return !!tween; },
    resize(w, h) {
      size = { w, h };
      camera.aspect = w / h;
      applyOffset();
      camera.updateProjectionMatrix();
      invalidate();
    },
    setFree(rect) {
      free = rect;
    },
    frame(box, { azimuth = 0, polar = 0.85, margin = 0.06, ms = 900 } = {}) {
      last = { box: box.clone(), azimuth, polar, margin };
      return go(solve(box, azimuth, polar, margin), ms);
    },
    refit(ms = 350) {
      if (!last) return Promise.resolve();
      return go(solve(last.box, last.azimuth, last.polar, last.margin), ms);
    },
    cancel() {
      if (!tween) return;
      tween.resolve();
      tween = null;
      Object.assign(offset, targetOffset());
      applyOffset();
    },
    // 返回 true 表示画面有变化
    update(now) {
      if (!tween) return controls.update();
      const k = Math.min(1, (now - tween.start) / tween.ms);
      const e = ease(k);
      const { from, goal, delta, fromOffset } = tween;
      place(
        from.target.clone().lerp(goal.target, e),
        Math.exp(THREE.MathUtils.lerp(Math.log(from.distance), Math.log(goal.distance), e)),
        from.azimuth + delta * e,
        THREE.MathUtils.lerp(from.polar, goal.polar, e),
      );
      const to = targetOffset();
      offset.x = THREE.MathUtils.lerp(fromOffset.x, to.x, e);
      offset.y = THREE.MathUtils.lerp(fromOffset.y, to.y, e);
      applyOffset();
      if (k >= 1) {
        const { resolve } = tween;
        tween = null;
        controls.update();
        resolve();
      }
      return true;
    },
  };
}
