import * as THREE from 'three';

// 报警三维闪烁：对场景中匹配 assetCode 的 Mesh 进行红色呼吸高亮。
export function createAlarmFlasher(scene) {
  const flashing = new Map();

  function findMeshes(assetCode) {
    const out = [];
    scene.traverse((obj) => {
      if (obj.isMesh && (obj.userData.assetCode === assetCode || obj.userData.name === assetCode)) {
        out.push(obj);
      }
    });
    return out;
  }

  function flash(assetCode, durationMs = 8000) {
    stop(assetCode);
    const meshes = findMeshes(assetCode);
    if (!meshes.length) return false;
    const records = meshes.map((mesh) => {
      const originalEmissive = mesh.material.emissive ? mesh.material.emissive.clone() : new THREE.Color(0,0,0);
      const originalHex = mesh.material.emissive?.getHex?.() ?? 0;
      return { mesh, originalEmissive, originalHex };
    });
    const start = performance.now();
    const id = setInterval(() => {
      const t = performance.now() - start;
      if (t >= durationMs) { stop(assetCode); return; }
      const k = (Math.sin(t * 0.008) + 1) / 2;
      records.forEach((r) => {
        if (r.mesh.material.emissive) {
          r.mesh.material.emissive.setHSL(0, 1, 0.2 + k * 0.3);
        }
      });
    }, 50);
    flashing.set(assetCode, { id, records });
    return true;
  }

  function stop(assetCode) {
    const rec = flashing.get(assetCode);
    if (!rec) return;
    clearInterval(rec.id);
    rec.records.forEach((r) => { if (r.mesh.material.emissive) r.mesh.material.emissive.copy(r.originalEmissive); });
    flashing.delete(assetCode);
  }

  function stopAll() {
    flashing.forEach((_, code) => stop(code));
  }

  return { flash, stop, stopAll };
}
