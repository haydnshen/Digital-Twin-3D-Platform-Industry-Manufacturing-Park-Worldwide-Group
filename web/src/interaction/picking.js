import * as THREE from 'three';
import { FactoryCoreSchema } from '../data/schema.js';
import { pulseInstance } from '../levels/level4-assets.js';

// 拾取：Raycaster 命中 BatchedMesh 取 batchId(=instanceId) → instanceMap 反查 deviceId。
// 命中 L1/L2 体块则回传建筑信息。onPick(selection) 由上层处理(高亮/面板)。
export function setupPicking({ renderer, camera, getTargets, onPick }) {
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  function onPointerDown(event) {
    const { batched, buildings = [] } = getTargets ? getTargets() : {};
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    // 先打设备 (BatchedMesh)
    if (batched) {
      const hits = raycaster.intersectObject(batched, true);
      if (hits.length) {
        const instanceId = hits[0].batchId;
        const meta = FactoryCoreSchema.instanceMap.get(instanceId);
        if (meta) {
          pulseInstance(batched, instanceId);
          console.log(`[pick] device instanceId=${instanceId} deviceId=${meta.deviceId} type=${meta.type}`);
          onPick && onPick({ kind: 'device', deviceId: meta.deviceId, name: meta.deviceId, type: meta.type, instanceId });
          return;
        }
      }
    }

    // 再打建筑体块 (L1/L2)
    if (buildings.length) {
      const bHits = raycaster.intersectObjects(buildings, false);
      if (bHits.length) {
        const obj = bHits[0].object;
        const ud = obj.userData || {};
        console.log(`[pick] building assetCode=${ud.assetCode} name=${ud.name}`);
        onPick && onPick({ kind: 'building', deviceId: ud.assetCode, name: ud.name || ud.assetCode, object: obj });
        return;
      }
    }

    onPick && onPick(null);
  }

  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  return () => renderer.domElement.removeEventListener('pointerdown', onPointerDown);
}
