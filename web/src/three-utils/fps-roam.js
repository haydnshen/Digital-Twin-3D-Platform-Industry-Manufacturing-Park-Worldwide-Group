import * as THREE from 'three';

/**
 * Generic WASD + mouse-look first-person roaming controller.
 * Hides/releases OrbitControls while active and restores it on stop.
 */
export function createFpsRoam({ camera, domElement, onStart, onStop } = {}) {
  let active = false;
  const velocity = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const keys = new Set();
  let lastX = 0;
  let lastY = 0;
  let savedPose = null;

  const speed = 18; // units per second
  const lookSpeed = 0.002;

  function onMouseMove(e) {
    if (!active) return;
    const movementX = e.movementX || e.mozMovementX || e.webkitMovementX || 0;
    const movementY = e.movementY || e.mozMovementY || e.webkitMovementY || 0;
    euler.setFromQuaternion(camera.quaternion);
    euler.y -= movementX * lookSpeed;
    euler.x -= movementY * lookSpeed;
    euler.x = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, euler.x));
    camera.quaternion.setFromEuler(euler);
  }

  function onKeyDown(e) {
    keys.add(e.code);
    if (e.code === 'Escape') stop();
  }

  function onKeyUp(e) {
    keys.delete(e.code);
  }

  function pointerLockChange() {
    if (document.pointerLockElement !== domElement && active) stop();
  }

  function update(delta) {
    if (!active) return;
    direction.set(0, 0, 0);
    if (keys.has('KeyW') || keys.has('ArrowUp')) direction.z -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) direction.z += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) direction.x -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) direction.x += 1;

    if (direction.lengthSq() > 0) {
      direction.normalize().multiplyScalar(speed * delta);
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      forward.y = 0;
      if (forward.lengthSq() > 0) forward.normalize();
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      right.y = 0;
      if (right.lengthSq() > 0) right.normalize();

      velocity.copy(forward).multiplyScalar(-direction.z);
      velocity.add(right.clone().multiplyScalar(direction.x));
      camera.position.add(velocity);
    }
  }

  function start() {
    if (active) return;
    active = true;
    savedPose = { position: camera.position.clone(), quaternion: camera.quaternion.clone() };
    keys.clear();
    domElement.requestPointerLock?.();
    document.addEventListener('pointerlockchange', pointerLockChange);
    domElement.addEventListener('mousemove', onMouseMove);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    onStart?.();
  }

  function stop() {
    if (!active) return;
    active = false;
    document.exitPointerLock?.();
    document.removeEventListener('pointerlockchange', pointerLockChange);
    domElement.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('keyup', onKeyUp);
    onStop?.(savedPose);
    savedPose = null;
  }

  return { start, stop, update, get active() { return active; } };
}
