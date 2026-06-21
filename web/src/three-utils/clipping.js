import * as THREE from 'three';

// 3D 剖切面管理：支持 X/Y/Z 三个轴向的半空间剖切
export function createClippingManager(scene) {
  const planes = {
    x: new THREE.Plane(new THREE.Vector3(1, 0, 0), 0),
    y: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
    z: new THREE.Plane(new THREE.Vector3(0, 0, 1), 0),
  };
  let activeAxis = null;
  let enabled = false;
  let offset = 0;

  function syncMaterials() {
    scene.traverse((obj) => {
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          m.clippingPlanes = enabled && activeAxis ? [planes[activeAxis]] : [];
          m.clipIntersection = false;
          m.needsUpdate = true;
        });
      }
    });
  }

  function setAxis(axis, value = 0) {
    if (!axis || !planes[axis]) {
      enabled = false;
      activeAxis = null;
      syncMaterials();
      return;
    }
    activeAxis = axis;
    offset = value;
    enabled = true;
    const normal = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
    planes[axis].set(normal, -value);
    syncMaterials();
  }

  function setOffset(value) {
    if (!activeAxis) return;
    offset = value;
    const normal = planes[activeAxis].normal;
    planes[activeAxis].set(normal, -value);
  }

  function disable() {
    enabled = false;
    activeAxis = null;
    syncMaterials();
  }

  return { setAxis, setOffset, disable, get activeAxis() { return activeAxis; }, get offset() { return offset; } };
}
