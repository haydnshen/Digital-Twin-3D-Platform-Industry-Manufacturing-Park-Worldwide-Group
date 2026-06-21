import * as THREE from 'three';
import { FactoryCoreSchema } from '../data/schema.js';
import { pulseInstance } from '../levels/level4-assets.js';
import { pulseRoomDevice } from '../levels/level3-room.js';

// 拾取：区分"点击"与"拖拽(轨道旋转)"，并识别 L1/L2/L3/L4 对象。
export function setupPicking({ renderer, camera, getTargets, onPick }) {
  const raycaster = new THREE.Raycaster();
  raycaster.params.Line.threshold = 4;
  const pointer = new THREE.Vector2();
  let downX = 0, downY = 0;

  const onDown = (e) => { downX = e.clientX; downY = e.clientY; };

  function onUp(event) {
    if (Math.hypot(event.clientX - downX, event.clientY - downY) > 6) return;
    const { batched, buildings = [], topicLines = [] } = getTargets ? getTargets() : {};
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    if (topicLines.length) {
      const lineHits = raycaster.intersectObjects(topicLines, false);
      if (lineHits.length) {
        const line = lineHits[0].object;
        const segment = line.userData?.topicSegment || {};
        onPick && onPick({
          kind: 'topic-segment',
          name: segment.name || segment.segmentCode || line.userData.semanticAssetCode,
          deviceId: segment.segmentCode || segment.assetCode || line.userData.semanticAssetCode,
          type: segment.assetType || segment.role || 'topic-segment',
          object: line,
          segment,
        });
        return;
      }
    }

    // L3 房间设备 BatchedMesh
    if (batched && batched.userData?.deviceMap) {
      const hits = raycaster.intersectObject(batched, true);
      if (hits.length) {
        const instanceId = hits[0].batchId;
        const meta = batched.userData.deviceMap.get(instanceId);
        if (meta) {
          pulseRoomDevice(batched, instanceId);
          onPick && onPick({ kind: 'room-device', deviceId: meta.deviceId, name: meta.name || meta.deviceId, type: meta.type, instanceId, object: batched });
          return;
        }
      }
    }

    // L4 海量设备 BatchedMesh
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

    // 建筑 / 楼层 / 房间
    if (buildings.length) {
      const bHits = raycaster.intersectObjects(buildings, false);
      if (bHits.length) {
        const ud = bHits[0].object.userData || {};
        if (ud.kind === 'floor') {
          onPick && onPick({ kind: 'floor', deviceId: ud.assetCode, name: ud.name, floorIndex: ud.floorIndex, object: bHits[0].object });
        } else if (ud.kind === 'room') {
          onPick && onPick({ kind: 'room', deviceId: ud.roomCode || ud.assetCode, name: ud.name, object: bHits[0].object });
        } else {
          onPick && onPick({ kind: 'building', deviceId: ud.assetCode, name: ud.name || ud.assetCode, object: bHits[0].object });
        }
        return;
      }
    }
  }

  renderer.domElement.addEventListener('pointerdown', onDown);
  renderer.domElement.addEventListener('pointerup', onUp);
  return () => {
    renderer.domElement.removeEventListener('pointerdown', onDown);
    renderer.domElement.removeEventListener('pointerup', onUp);
  };
}
