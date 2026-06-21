import * as THREE from 'three';
import { buildBuildingLevels, highlightFloor } from './level2-building.js';
import { buildRoomLevel, pulseRoomDevice } from './level3-room.js';
import { fitCameraToBox } from './level1-env.js';

// 简易层级状态机：L1(园区) -> L2(单体楼层) -> L3(楼层房间/设备) -> L4(海量设备/地毯)
export function createLevelManager({ scene, camera, controls, getEnv, onPick }) {
  let state = { level: 'L1', building: null, floor: null };
  let l2 = null;
  let l3 = null;

  function clearL2() {
    if (l2) { scene.remove(l2.group); l2.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); l2 = null; }
  }
  function clearL3() {
    if (l3) { scene.remove(l3.group); l3.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); l3 = null; }
  }

  function footprintFromMesh(mesh) {
    const geo = mesh.geometry;
    if (!geo) return [];
    const pos = geo.attributes.position;
    const pts = [];
    for (let i = 0; i < pos.count; i += 1) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, i);
      mesh.localToWorld(v);
      pts.push([v.x, v.z]);
    }
    // 去重并取最外层（简化：用包围盒）
    if (pts.length < 4) return [];
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minZ = Math.min(...zs), maxZ = Math.max(...zs);
    return [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ], [minX, minZ]];
  }

  function enterBuilding(buildingMesh) {
    clearL3();
    clearL2();
    const env = getEnv();
    env.group.visible = false;
    if (env.batched) env.batched.visible = false;
    state = { level: 'L2', building: buildingMesh, floor: null };
    const footprint = footprintFromMesh(buildingMesh);
    l2 = buildBuildingLevels({
      footprint,
      floors: 4,
      floorHeight: 3.6,
      assetCode: buildingMesh.userData?.assetCode || 'BUILDING',
      name: buildingMesh.userData?.name || '单体建筑',
    });
    scene.add(l2.group);
    fitCameraToBox(camera, controls, l2.bbox, 1.6);
  }

  function enterFloor(floorMesh) {
    clearL3();
    state = { level: 'L3', building: state.building, floor: floorMesh };
    const footprint = floorMesh.geometry ? footprintFromMesh(floorMesh) : [];
    l3 = buildRoomLevel({
      footprint,
      floorIndex: floorMesh.userData?.floorIndex ?? 1,
      assetCode: floorMesh.userData?.assetCode || 'FLOOR',
      name: floorMesh.userData?.name || '楼层',
    });
    scene.add(l3.group);
    fitCameraToBox(camera, controls, l3.bbox, 1.4);
  }

  function backToCampus() {
    clearL3();
    clearL2();
    state = { level: 'L1', building: null, floor: null };
    const env = getEnv();
    env.group.visible = true;
    if (env.batched) env.batched.visible = true;
    fitCameraToBox(camera, controls, env.currentBbox || new THREE.Box3(new THREE.Vector3(-200, 0, -200), new THREE.Vector3(200, 30, 200)), 1.4);
  }

  function setLevel(level) {
    if (level === 'campus' || level === 'L1') backToCampus();
    else if (level === 'floor' || level === 'L2') {
      if (!l2 && state.building) enterBuilding(state.building);
    }
    // L3/L4 由拾取触发
  }

  function handlePick(sel) {
    if (!sel) return;
    if (sel.kind === 'building' && sel.object) {
      enterBuilding(sel.object);
      onPick?.({ kind: 'building', deviceId: sel.deviceId, name: sel.name, object: sel.object });
      return;
    }
    if (sel.kind === 'floor') {
      highlightFloor(sel.object, true);
      enterFloor(sel.object);
      onPick?.({ kind: 'floor', deviceId: sel.object.userData?.assetCode, name: sel.object.userData?.name, floorIndex: sel.object.userData?.floorIndex, object: sel.object });
      return;
    }
    if (sel.kind === 'room') {
      onPick?.(sel);
      return;
    }
    if (sel.kind === 'room-device') {
      pulseRoomDevice(l3?.batched, sel.instanceId);
      onPick?.(sel);
      return;
    }
    onPick?.(sel);
  }

  function getPickTargets() {
    const targets = { batched: null, buildings: [], topicLines: [] };
    if (state.level === 'L1') {
      const env = getEnv();
      targets.batched = env.batched;
      targets.buildings = env.buildings;
    } else if (state.level === 'L2' && l2) {
      targets.buildings = l2.floors;
    } else if (state.level === 'L3' && l3) {
      targets.batched = l3.batched;
      targets.buildings = l3.rooms;
    }
    return targets;
  }

  return {
    get state() { return state; },
    get l2() { return l2; },
    get l3() { return l3; },
    enterBuilding,
    enterFloor,
    backToCampus,
    setLevel,
    handlePick,
    getPickTargets,
  };
}
