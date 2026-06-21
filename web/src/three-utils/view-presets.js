import * as THREE from 'three';

// 3D 视角预设管理：保存/恢复相机位置与目标
export function createViewPresetManager({ camera, controls }) {
  function applyPreset(preset) {
    if (!preset) return;
    const pos = preset.camera_position || preset.cameraPosition;
    const target = preset.target;
    if (!pos || !target) return;
    camera.position.set(Number(pos.x) || 0, Number(pos.y) || 0, Number(pos.z) || 0);
    controls.target.set(Number(target.x) || 0, Number(target.y) || 0, Number(target.z) || 0);
    if (preset.fov) {
      camera.fov = Number(preset.fov);
      camera.updateProjectionMatrix();
    }
    controls.update();
  }

  function capturePreset(name) {
    return {
      name,
      cameraPosition: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      target: { x: controls.target.x, y: controls.target.y, z: controls.target.z },
      fov: camera.fov,
    };
  }

  return { applyPreset, capturePreset };
}

// 内建默认预设：领导观 / 工艺视角 / 夜间模式
export function getDefaultPresets() {
  return [
    { name: '领导观', cameraPosition: { x: 180, y: 120, z: 180 }, target: { x: 0, y: 0, z: 0 }, fov: 60 },
    { name: '工艺视角', cameraPosition: { x: 0, y: 80, z: 220 }, target: { x: 0, y: 0, z: 0 }, fov: 50 },
    { name: '夜间模式', cameraPosition: { x: -150, y: 100, z: -150 }, target: { x: 0, y: 0, z: 0 }, fov: 60 },
  ];
}
