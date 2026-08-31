import * as THREE from 'three';

/**
 * 日间 / 夜间环境切换器（雨、雾已按需求移除）。
 * 日间 = 建筑白模展示最佳实践：浅灰白天空 + 高照度布光 + 浅色地面（物理沙盘观感）；
 * 夜间 = 近黑深空 + 低照度布光 + 深色地面（控制室大屏观感）。
 * 雾距通过 getFogExtent() 按园区尺度实时取值，避免大园区被短距雾吞掉。
 */
export function createDayNightController({ scene, renderer, camera, getFogExtent } = {}) {
  let mode = 'night';

  const PRESETS = {
    day: {
      bg: 0xe8edf2,        // 浅灰白（纯白过曝，建筑白模标配的"摄影棚灰白"）
      ground: 0xd7dde3,    // 浅混凝土色地面
      hemi: 1.65,
      key: 1.85,
      fill: 0.28,
      hemiGround: 0x8f9aa4,
    },
    night: {
      bg: 0x05070d,        // 近黑
      ground: 0x0d1014,    // 深色地面
      hemi: 0.55,
      key: 0.62,
      fill: 0.22,
      hemiGround: 0x0c1a20,
    },
  };

  // 场景对象引用（惰性查找：灯光在 createScene 创建，ground 同理）
  let hemi = null, key = null, fill = null;
  const discover = () => {
    scene.traverse((o) => {
      if (o.isHemisphereLight) hemi = o;
      else if (o.isDirectionalLight && o.castShadow) key = o;
      else if (o.isDirectionalLight) fill = o;
    });
  };

  const originalBg = scene.background ? scene.background.clone() : null;
  const originalFog = scene.fog ? { color: scene.fog.color.clone(), near: scene.fog.near, far: scene.fog.far } : null;

  function fogRange() {
    if (typeof getFogExtent === 'function') {
      const r = getFogExtent();
      if (r && Number.isFinite(r.near) && Number.isFinite(r.far)) return r;
    }
    return { near: 800, far: 4000 };
  }

  function setMode(next) {
    mode = next === 'day' ? 'day' : 'night';
    const p = PRESETS[mode];
    scene.background = new THREE.Color(p.bg);
    const { near, far } = fogRange();
    scene.fog = new THREE.Fog(p.bg, near, far);
    discover();
    if (hemi) { hemi.intensity = p.hemi; if (p.hemiGround) hemi.groundColor = new THREE.Color(p.hemiGround); }
    if (key) key.intensity = p.key;
    if (fill) fill.intensity = p.fill;
    const ground = scene.getObjectByName('ground');
    if (ground?.material) ground.material.color.setHex(p.ground);
  }

  return {
    setMode,
    // 站点切换 / 视角复位后按新园区尺度重算雾程（保持当前模式配色）
    refresh: () => setMode(mode),
    get mode() { return mode; },
    dispose() {
      scene.background = originalBg;
      scene.fog = originalFog ? new THREE.Fog(originalFog.color, originalFog.near, originalFog.far) : null;
    },
  };
}
