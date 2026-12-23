import * as THREE from 'three/webgpu';

/**
 * Generic measurement tool for industrial-park digital twin.
 * Supports distance / area / angle / height via canvas clicks + raycaster.
 */
export function createMeasurementTool({ container, camera, scene, renderer }) {
  const root = new THREE.Group();
  root.name = 'measurement-root';
  scene.add(root);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const points = []; // clicked anchor points in world space
  let mode = 'none';
  let labels = [];
  let active = false;
  let _onPointerDown = null;
  let _onPointerUp = null;

  const labelHost = document.createElement('div');
  labelHost.className = 'measure-label-host';
  labelHost.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;';
  (container || renderer.domElement.parentElement || document.body).appendChild(labelHost);

  const lineMaterial = new THREE.LineBasicMaterial({ color: 0x67e8f9, depthTest: false, transparent: true, opacity: 0.95 });
  const pointMaterial = new THREE.MeshBasicMaterial({ color: 0x67e8f9, depthTest: false });
  const pointGeo = new THREE.SphereGeometry(1, 12, 12);
  const fillMaterial = new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthTest: false });

  function clear() {
    while (root.children.length) {
      const c = root.children[0];
      if (c.geometry && c.geometry !== pointGeo) c.geometry.dispose();
      root.remove(c);
    }
    points.length = 0;
    labels.forEach((l) => l.el.remove());
    labels = [];
  }

  function setMode(next) {
    mode = next || 'none';
    active = mode !== 'none';
    if (!active) clear();
  }

  function rayToGround(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(scene.children, true);
    for (const h of hits) {
      // 跳过自身、光柱/光晕/轮廓线等透明装饰
      if (h.object === root || h.object.parent === root || h.object.material?.transparent) continue;
      return h.point.clone();
    }
    return null;
  }

  function projectToScreen(v) {
    const temp = v.clone().project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return {
      x: (temp.x + 1) * 0.5 * rect.width + rect.left,
      y: (-temp.y + 1) * 0.5 * rect.height + rect.top,
      visible: temp.z < 1,
    };
  }

  function addLabel(text, pos) {
    const el = document.createElement('div');
    el.className = 'measure-label';
    el.textContent = text;
    labelHost.appendChild(el);
    const label = { el, pos };
    labels.push(label);
    updateLabel(label);
    return label;
  }

  function updateLabels() {
    // 端点按相机距离缩放，任何缩放级别下约 10px
    root.children.forEach((c) => { if (c.geometry === pointGeo) c.scale.setScalar(camera.position.distanceTo(c.position) * 0.005); });
    labels.forEach(updateLabel);
  }

  function updateLabel(label) {
    const p = projectToScreen(label.pos);
    label.el.style.left = `${p.x}px`;
    label.el.style.top = `${p.y}px`;
    label.el.style.visibility = p.visible ? 'visible' : 'hidden';
  }

  function addPointMesh(p) {
    const m = new THREE.Mesh(pointGeo, pointMaterial);
    m.position.copy(p);
    m.scale.setScalar(camera.position.distanceTo(p) * 0.005);
    m.renderOrder = 999;
    root.add(m);
  }

  function addLine(a, b) {
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const line = new THREE.Line(geo, lineMaterial);
    line.renderOrder = 998;
    root.add(line);
    return line;
  }

  function dist(a, b) {
    return a.distanceTo(b).toFixed(2);
  }

  function polygonArea(pts) {
    if (pts.length < 3) return 0;
    let area = 0;
    const ref = pts[0];
    const n = new THREE.Vector3();
    for (let i = 1; i < pts.length - 1; i++) {
      const v1 = new THREE.Vector3().subVectors(pts[i], ref);
      const v2 = new THREE.Vector3().subVectors(pts[i + 1], ref);
      const c = new THREE.Vector3().crossVectors(v1, v2);
      area += c.length() * 0.5;
    }
    return area.toFixed(2);
  }

  function angle3p(a, b, c) {
    const ba = new THREE.Vector3().subVectors(a, b);
    const bc = new THREE.Vector3().subVectors(c, b);
    const dot = ba.dot(bc);
    const mag = ba.length() * bc.length();
    if (mag === 0) return 0;
    const rad = Math.acos(Math.max(-1, Math.min(1, dot / mag)));
    return (rad * 180 / Math.PI).toFixed(1);
  }

  function removeTransient() {
    // remove preview lines/points/fills (everything)
    while (root.children.length) {
      const c = root.children[0];
      if (c.geometry && c.geometry !== pointGeo) c.geometry.dispose();
      root.remove(c);
    }
    labels.forEach((l) => l.el.remove());
    labels = [];
  }

  function redraw() {
    removeTransient();
    if (points.length === 0) return;
    points.forEach(addPointMesh);
    if (mode === 'distance') {
      let total = 0;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        addLine(a, b);
        const d = a.distanceTo(b);
        total += d;
        const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
        addLabel(`${d.toFixed(2)}m`, mid);
      }
      if (points.length > 2) {
        addLabel(`总计 ${total.toFixed(2)}m`, points[points.length - 1].clone().add(new THREE.Vector3(0, 2, 0)));
      }
    } else if (mode === 'area') {
      for (let i = 0; i < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        if (i < points.length - 1 || points.length > 2) addLine(a, b);
      }
      if (points.length >= 3) {
        const shape = new THREE.Shape(points.map((p) => new THREE.Vector2(p.x, p.z)));
        const geo = new THREE.ShapeGeometry(shape);
        const mesh = new THREE.Mesh(geo, fillMaterial);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.y = points[0].y + 0.02;
        mesh.renderOrder = 997;
        root.add(mesh);
        const centroid = new THREE.Vector3();
        points.forEach((p) => centroid.add(p));
        centroid.divideScalar(points.length);
        addLabel(`面积 ${polygonArea(points)}m²`, centroid);
      }
    } else if (mode === 'angle') {
      if (points.length >= 2) addLine(points[0], points[1]);
      if (points.length >= 3) {
        addLine(points[1], points[2]);
        const ang = angle3p(points[0], points[1], points[2]);
        addLabel(`角度 ${ang}°`, points[1].clone().add(new THREE.Vector3(0, 1.5, 0)));
      }
    } else if (mode === 'height') {
      if (points.length >= 2) {
        const a = points[0];
        const b = points[1];
        const bottom = a.clone(); bottom.y = Math.min(a.y, b.y);
        const top = a.clone(); top.y = Math.max(a.y, b.y);
        addLine(bottom, top);
        addLine(a, b);
        addLabel(`高度 ${Math.abs(a.y - b.y).toFixed(2)}m`, new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5));
      }
    }
  }

  function onPointerDown(e) {
    if (!active) return;
    _onPointerDown = { x: e.clientX, y: e.clientY };
  }

  function onPointerUp(e) {
    if (!active) return;
    if (_onPointerDown && Math.hypot(e.clientX - _onPointerDown.x, e.clientY - _onPointerDown.y) > 6) return;
    e.stopImmediatePropagation();
    const p = rayToGround(e.clientX, e.clientY);
    if (!p) return;

    if (mode === 'angle' && points.length >= 3) points.length = 0;
    if (mode === 'height' && points.length >= 2) points.length = 0;
    points.push(p);
    redraw();
  }

  renderer.domElement.addEventListener('pointerdown', onPointerDown, { capture: true });
  renderer.domElement.addEventListener('pointerup', onPointerUp, { capture: true });

  return {
    setMode,
    clear,
    updateLabels,
    dispose() {
      clear();
      labelHost.remove();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown, { capture: true });
      renderer.domElement.removeEventListener('pointerup', onPointerUp, { capture: true });
      lineMaterial.dispose();
      pointMaterial.dispose();
      pointGeo.dispose();
      fillMaterial.dispose();
      scene.remove(root);
    },
  };
}
