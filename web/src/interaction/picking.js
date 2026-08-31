import * as THREE from 'three';
import { FactoryCoreSchema } from '../data/schema.js';
import { pulseInstance } from '../levels/level4-assets.js';

// 拾取：区分"点击"与"拖拽(轨道旋转)"，识别园区建筑(合并白模)、设备地毯与专题管段。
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

    // L4 海量设备 BatchedMesh（园区地面设备地毯）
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

    // 建筑：合并白模(face→aBldg 反查逐栋元数据) 或逐栋独立网格(资产树上传路径)
    if (buildings.length) {
      const bHits = raycaster.intersectObjects(buildings, false);
      if (bHits.length) {
        const ud = bHits[0].object.userData || {};
        if (ud.kind === 'building-batched') {
          const attr = bHits[0].object.geometry.attributes.aBldg;
          const idx = attr ? Math.round(attr.getX(bHits[0].face.a)) : -1;
          const m = ud.meta?.[idx];
          if (m) {
            onPick && onPick({ kind: 'building', deviceId: m.assetCode, name: m.name || m.assetCode, object: bHits[0].object, buildingIndex: idx, center: m.center, height: m.height, radius: m.radius });
            return;
          }
        } else {
          onPick && onPick({ kind: 'building', deviceId: ud.assetCode, name: ud.name || ud.assetCode, object: bHits[0].object });
          return;
        }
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
