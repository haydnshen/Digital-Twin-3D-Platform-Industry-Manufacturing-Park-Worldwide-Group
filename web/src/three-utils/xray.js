/**
 * Generic X-Ray / transparent mode controller for industrial digital twin.
 * Lowers opacity of building meshes and ground, while preserving original state.
 */
export function createXrayController(scene) {
  let active = false;
  const originals = new Map(); // mesh -> { opacity, transparent }

  function isTarget(o) {
    if (!o.material) return false;
    // target buildings (named/group semantics) and ground
    if (o.name === 'ground') return true;
    if (o.userData?.kind === 'building' || o.userData?.kind === 'floor' || o.userData?.kind === 'room') return true;
    // fall back: meshes inside the site group with opaque standard materials
    if (o.userData?.assetCode) return true;
    return false;
  }

  function collectTargets() {
    const targets = [];
    scene.traverse((o) => {
      if (isTarget(o)) targets.push(o);
    });
    return targets;
  }

  function toggle(opacity = 0.35) {
    if (active) {
      restore();
      return false;
    }
    const targets = collectTargets();
    for (const m of targets) {
      const mat = m.material;
      if (!mat) continue;
      originals.set(m, { opacity: mat.opacity, transparent: mat.transparent });
      mat.transparent = true;
      mat.opacity = opacity;
    }
    active = true;
    return true;
  }

  function restore() {
    originals.forEach((state, m) => {
      if (!m.material) return;
      m.material.opacity = state.opacity;
      m.material.transparent = state.transparent;
    });
    originals.clear();
    active = false;
  }

  return { toggle, restore, get active() { return active; } };
}
