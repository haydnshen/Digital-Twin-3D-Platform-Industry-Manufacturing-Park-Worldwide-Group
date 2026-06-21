import * as THREE from 'three';

// 3D 爆炸图：将一组 mesh 沿其中心向外偏移，支持 L2 楼层/L3 房间/管网
export function createExplodeController(group) {
  let currentGroup = group;
  let originals = [];
  let exploded = false;

  function capture() {
    originals = [];
    currentGroup.traverse((obj) => {
      if (obj.isMesh && obj.parent === currentGroup) {
        originals.push({ obj, origin: obj.position.clone() });
      }
    });
  }

  function restore() {
    originals.forEach(({ obj, origin }) => { obj.position.copy(origin); });
    exploded = false;
  }

  function setGroup(newGroup) {
    if (currentGroup === newGroup) return;
    if (exploded) restore();
    currentGroup = newGroup;
    originals = [];
  }

  function setFactor(factor = 0) {
    if (!originals.length) capture();
    const center = new THREE.Vector3();
    originals.forEach(({ origin }) => center.add(origin));
    center.divideScalar(originals.length || 1);
    originals.forEach(({ obj, origin }) => {
      const dir = new THREE.Vector3().subVectors(origin, center);
      obj.position.copy(origin).add(dir.multiplyScalar(factor));
    });
    exploded = factor > 0;
  }

  function toggle(factor = 0.6) {
    setFactor(exploded ? 0 : factor);
  }

  return { setGroup, setFactor, toggle, get exploded() { return exploded; } };
}
