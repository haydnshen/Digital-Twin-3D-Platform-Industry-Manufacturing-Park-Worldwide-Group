import * as THREE from 'three';

/**
 * Generic day / night / rain / fog controller for industrial digital twin.
 */
export function createDayNightController({ scene, renderer, camera }) {
  let mode = 'day';
  let rainSystem = null;
  let rainGeo = null;
  let rainMat = null;

  const dayBg = new THREE.Color(0x87ceeb);
  const nightBg = new THREE.Color(0x0b0f17);
  const rainBg = new THREE.Color(0x2a2f38);
  const fogBg = new THREE.Color(0x6b7280);

  const lights = [];
  scene.traverse((o) => {
    if (o.isLight) lights.push(o);
  });
  const originalBg = scene.background ? scene.background.clone() : new THREE.Color(0x14161b);
  const originalFog = scene.fog ? { color: scene.fog.color.clone(), near: scene.fog.near, far: scene.fog.far } : null;

  function setIntensity(intensity) {
    lights.forEach((l) => {
      if (!l.userData._origIntensity) l.userData._origIntensity = l.intensity;
      l.intensity = l.userData._origIntensity * intensity;
    });
  }

  function removeRain() {
    if (rainSystem) {
      scene.remove(rainSystem);
      rainSystem = null;
    }
    if (rainGeo) { rainGeo.dispose(); rainGeo = null; }
    if (rainMat) { rainMat.dispose(); rainMat = null; }
  }

  function createRain() {
    removeRain();
    const count = 6000;
    rainGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const vels = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 800;
      positions[i * 3 + 1] = Math.random() * 300;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 800;
      vels[i] = 60 + Math.random() * 80;
    }
    rainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    rainGeo.setAttribute('velocity', new THREE.BufferAttribute(vels, 1));
    rainMat = new THREE.PointsMaterial({
      color: 0xaecbe4,
      size: 0.6,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    rainSystem = new THREE.Points(rainGeo, rainMat);
    rainSystem.name = 'weather-rain';
    scene.add(rainSystem);
  }

  function updateRain(delta) {
    if (!rainSystem) return;
    const pos = rainGeo.attributes.position.array;
    const vel = rainGeo.attributes.velocity.array;
    const cam = camera.position;
    for (let i = 0; i < vel.length; i++) {
      pos[i * 3 + 1] -= vel[i] * delta;
      if (pos[i * 3 + 1] < 0) {
        pos[i * 3] = cam.x + (Math.random() - 0.5) * 500;
        pos[i * 3 + 1] = 200 + Math.random() * 100;
        pos[i * 3 + 2] = cam.z + (Math.random() - 0.5) * 500;
      }
    }
    rainGeo.attributes.position.needsUpdate = true;
  }

  function setMode(next) {
    mode = next || 'day';
    removeRain();
    if (mode === 'day') {
      scene.background = dayBg;
      scene.fog = originalFog ? new THREE.Fog(originalFog.color, originalFog.near, originalFog.far) : null;
      setIntensity(1);
    } else if (mode === 'night') {
      scene.background = nightBg;
      scene.fog = new THREE.Fog(nightBg, 60, 900);
      setIntensity(0.35);
    } else if (mode === 'rain') {
      scene.background = rainBg;
      scene.fog = new THREE.Fog(rainBg, 40, 500);
      setIntensity(0.55);
      createRain();
    } else if (mode === 'fog') {
      scene.background = fogBg;
      scene.fog = new THREE.Fog(fogBg, 20, 260);
      setIntensity(0.75);
    }
  }

  return {
    setMode,
    get mode() { return mode; },
    update(delta) { updateRain(delta); },
    dispose() {
      removeRain();
      scene.background = originalBg;
      scene.fog = originalFog ? new THREE.Fog(originalFog.color, originalFog.near, originalFog.far) : null;
      lights.forEach((l) => { if (l.userData._origIntensity != null) l.intensity = l.userData._origIntensity; });
    },
  };
}
