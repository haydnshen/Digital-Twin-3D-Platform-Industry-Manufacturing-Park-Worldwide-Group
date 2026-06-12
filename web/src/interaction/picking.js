import * as THREE from 'three';
import { FactoryCoreSchema } from '../data/schema.js';
import { pulseInstance } from '../levels/level4-assets.js';

// 拾取：区分"点击"与"拖拽(轨道旋转)"。
// - 拖拽(移动>阈值)：视为转视角，不触发选中、不取消当前选中(保住置灰)。
// - 点击命中对象：选中并回传(building/device)。
// - 点击空白：不取消选中(避免转视角想居中时丢失置灰)。取消选中走 ESC(由上层处理)。
export function setupPicking({ renderer, camera, getTargets, onPick }) {
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0, downY = 0;

  const onDown = (e) => { downX = e.clientX; downY = e.clientY; };

  function onUp(event) {
    if (Math.hypot(event.clientX - downX, event.clientY - downY) > 6) return; // 拖拽 → 忽略
    const { batched, buildings = [] } = getTargets ? getTargets() : {};
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    if (batched) {
      const hits = raycaster.intersectObject(batched, true);
      if (hits.length) {
        const instanceId = hits[0].batchId;
        const meta = FactoryCoreSchema.instanceMap.get(instanceId);
        if (meta) {
          pulseInstance(batched, instanceId);
          onPick && onPick({ kind: 'device', deviceId: meta.deviceId, name: meta.deviceId, type: meta.type, instanceId });
          return;
        }
      }
    }
    if (buildings.length) {
      const bHits = raycaster.intersectObjects(buildings, false);
      if (bHits.length) {
        const ud = bHits[0].object.userData || {};
        onPick && onPick({ kind: 'building', deviceId: ud.assetCode, name: ud.name || ud.assetCode, object: bHits[0].object });
        return;
      }
    }
    // 点击空白：保持当前选中(不取消)
  }

  renderer.domElement.addEventListener('pointerdown', onDown);
  renderer.domElement.addEventListener('pointerup', onUp);
  return () => {
    renderer.domElement.removeEventListener('pointerdown', onDown);
    renderer.domElement.removeEventListener('pointerup', onUp);
  };
}
