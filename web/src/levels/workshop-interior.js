// 车间内部场景：3 条产线，每条一条输送线 + 两侧各 10 台重点设备。全部 InstancedMesh。
import * as THREE from 'three/webgpu';
import { abs, clamp, float, fract, fwidth, length, max, mix, oneMinus, positionWorld, smoothstep, uniform, uv, vec2 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSkyScene } from '../core/scene.js';
import { machineGeometry, SHAPE_HEIGHT } from './machine-shapes.js';
import { STATUS_COLOR } from '../data/format.js';

const LINE_GAP = 19;
const SLOT = 8.4;
const SIDE = 5.2;
const HALF_X = 49;
const HALF_Z = 31;
const BELT_HALF = 42.5;

const lineZ = (i) => (i - 1) * LINE_GAP;
const deviceXZ = (li, no) => ({ x: (Math.floor((no - 1) / 2) - 4.5) * SLOT, z: lineZ(li) + (no % 2 ? -SIDE : SIDE), side: no % 2 ? -1 : 1 });
const dummy = new THREE.Object3D();
const color = new THREE.Color();

function instanced(geo, material, count) {
  const mesh = new THREE.InstancedMesh(geo, material, count);
  mesh.frustumCulled = false;
  return mesh;
}
function setAt(mesh, i, x, y, z, ry = 0, s = 1) {
  dummy.position.set(x, y, z);
  dummy.rotation.set(0, ry, 0);
  dummy.scale.setScalar(s);
  dummy.updateMatrix();
  mesh.setMatrixAt(i, dummy.matrix);
}
const basic = (hex, opacity = 1, extra = {}) => new THREE.MeshBasicNodeMaterial({ color: hex, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, ...extra });
const lambert = (extra = {}) => new THREE.MeshLambertNodeMaterial(extra);
function slab(w, h, d, x, y, z) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}
function merged(list, material) {
  const geo = mergeGeometries(list, false);
  list.forEach((g) => g.dispose());
  return new THREE.Mesh(geo, material);
}

const col = (hex) => uniform(new THREE.Color(hex));

// 地面/地坪/天空的日夜两套颜色
const PALETTE = {
  night: { lane: 0x34445a, floor: 0x1f2a3a, seam: 0x4a5d77, apron: 0x080e18, grid: 0x17263b, skyTop: 0x060b14, skyLow: 0x101b2b },
  day: { lane: 0xc4ceda, floor: 0xa9b5c4, seam: 0x8493a7, apron: 0xb6c1ce, grid: 0x93a2b5, skyTop: 0x9dbfe0, skyLow: 0xdbe4ee },
};

// 径向柔边贴片：设备接触阴影、灯光光斑
function radial(color, opacity, additive = false) {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, ...(additive ? { blending: THREE.AdditiveBlending } : {}) });
  m.colorNode = col(color);
  m.opacityNode = oneMinus(smoothstep(0.35, 1.0, length(uv().sub(0.5)).mul(2))).mul(opacity);
  return m;
}

// 地面喷字：画到 canvas 再贴到地面
function floorText(text, height) {
  const canvas = document.createElement('canvas');
  const px = 96;
  const font = `600 ${px * 0.78}px "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`;
  let ctx = canvas.getContext('2d');
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 8;
  canvas.height = px;
  ctx = canvas.getContext('2d');
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#c9d8ea';
  ctx.fillText(text, 4, px / 2 + 2);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const width = (canvas.width / canvas.height) * height;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial({ map, transparent: true, depthWrite: false, opacity: 0.85 }));
  mesh.userData.width = width;
  return mesh;
}

function buildShell(workshop) {
  const group = new THREE.Group();
  const tone = Object.fromEntries(Object.entries(PALETTE.night).map(([k, v]) => [k, col(v)]));
  group.userData.tone = tone;

  // 地面：混凝土 6 m 分缝 + 每条线上方灯带投下的亮区 + 四周压暗
  const floorMat = lambert();
  const p = positionWorld.xz;
  const g = p.div(6);
  const dist = abs(fract(g.sub(0.5)).sub(0.5)).div(fwidth(g));
  const seam = oneMinus(clamp(dist.x.min(dist.y), 0, 1));
  const lane = oneMinus(smoothstep(2, 9.5, abs(fract(p.y.div(LINE_GAP).add(0.5)).sub(0.5)).mul(LINE_GAP)));
  const edge = max(abs(p.x).div(HALF_X), abs(p.y).div(HALF_Z));
  const base = mix(tone.floor, tone.lane, lane);
  floorMat.colorNode = mix(base, tone.seam, seam.mul(0.55)).mul(oneMinus(smoothstep(0.72, 1.05, edge).mul(0.42)));
  group.add(new THREE.Mesh(new THREE.PlaneGeometry(HALF_X * 2, HALF_Z * 2).rotateX(-Math.PI / 2), floorMat));

  // 车间外地坪：淡网格向远处消隐
  const apronMat = new THREE.MeshBasicNodeMaterial();
  const ag = p.div(12);
  const ad = abs(fract(ag.sub(0.5)).sub(0.5)).div(fwidth(ag));
  const fadeOut = oneMinus(smoothstep(50, 150, length(p.mul(vec2(0.75, 1)))));
  apronMat.colorNode = mix(tone.apron, tone.grid, oneMinus(clamp(ad.x.min(ad.y), 0, 1)).mul(fadeOut));
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2), apronMat);
  apron.position.y = -0.3;
  group.add(apron);

  // 地面标线：作业区、黄色通道线、行走方向箭头、线端斑马线
  const yellow = [];
  const zones = [];
  const paint = [];
  for (let i = 0; i < 3; i += 1) {
    const z = lineZ(i);
    zones.push(slab(HALF_X * 2 - 10, 0.02, 15.6, 0, 0.02, z));
    for (const dz of [-8.4, 8.4]) yellow.push(slab(HALF_X * 2 - 8, 0.04, 0.22, 0, 0.05, z + dz));
    for (let x = -14; x <= 38; x += 13) {
      for (const [dz, ry] of [[-0.4, -0.7], [0.4, 0.7]]) {
        const chevron = new THREE.BoxGeometry(1.3, 0.03, 0.24);
        chevron.rotateY(ry);
        chevron.translate(x, 0.05, z + 9.5 + dz);
        paint.push(chevron);
      }
    }
  }
  for (const x of [-45.8, 45.8]) for (let z = -28; z <= 28; z += 1.8) paint.push(slab(2.2, 0.04, 0.8, x, 0.05, z));
  group.add(merged(zones, basic(0x0d1726, 0.45)), merged(yellow, basic(0xe0ab24)), merged(paint, basic(0x8496ae, 0.5)));

  // 产线名称喷在通道里(靠线头一侧)
  workshop.lines.forEach((line, i) => {
    const label = floorText(`F${String(i + 1).padStart(2, '0')}  ${line.name}`, 2.1);
    label.position.set(-43 + label.userData.width / 2, 0.08, lineZ(i) + 9.55);
    group.add(label);
  });

  // 剖切围墙：远侧两面较高，近侧只留墙脚
  const walls = [slab(HALF_X * 2 + 1, 4.6, 0.8, 0, 2.3, -HALF_Z - 0.4), slab(0.8, 4.6, HALF_Z * 2 + 1, -HALF_X - 0.4, 2.3, 0), slab(HALF_X * 2 + 1, 0.6, 0.8, 0, 0.3, HALF_Z + 0.4), slab(0.8, 0.6, HALF_Z * 2 + 1, HALF_X + 0.4, 0.3, 0)];
  const caps = [slab(HALF_X * 2 + 1, 0.18, 0.9, 0, 4.7, -HALF_Z - 0.4), slab(0.9, 0.18, HALF_Z * 2 + 1, -HALF_X - 0.4, 4.7, 0), slab(HALF_X * 2 + 1, 0.1, 0.85, 0, 0.65, HALF_Z + 0.4), slab(0.85, 0.1, HALF_Z * 2 + 1, HALF_X + 0.4, 0.65, 0)];
  const columns = [];
  const windows = [];
  for (let x = -HALF_X; x <= HALF_X + 0.1; x += (HALF_X * 2) / 7) columns.push(slab(1.1, 8, 1.1, x, 4, -HALF_Z - 0.4));
  for (let z = -HALF_Z + (HALF_Z * 2) / 4; z <= HALF_Z + 0.1; z += (HALF_Z * 2) / 4) columns.push(slab(1.1, 8, 1.1, -HALF_X - 0.4, 4, z));
  for (let x = -HALF_X + 2.5; x < HALF_X - 2; x += 3.5) windows.push(slab(2.4, 1.1, 0.1, x, 3.2, -HALF_Z + 0.04));
  for (let z = -HALF_Z + 2.5; z < HALF_Z - 2; z += 3.5) windows.push(slab(0.1, 1.1, 2.4, -HALF_X + 0.04, 3.2, z));
  group.add(merged(walls, lambert({ color: 0x324259 })), merged(caps, basic(0x6cc4da)), merged(columns, lambert({ color: 0x55708f })), merged(windows, basic(0x2f6f8f)));

  // 能源管廊：沿后墙的电力桥架(青)与蒸汽管(橙)，下到各条线
  const power = [slab(HALF_X * 2 - 4, 0.28, 0.28, 0, 1.9, -HALF_Z + 0.7)];
  const steam = [slab(HALF_X * 2 - 4, 0.42, 0.42, 0, 1.15, -HALF_Z + 0.8)];
  for (let i = 0; i < 3; i += 1) {
    const z = lineZ(i);
    power.push(slab(0.22, 0.1, z + HALF_Z - 0.7, 45.2 - i * 0.9, 0.1, (z - HALF_Z + 0.7) / 2), slab(2.6 + i * 0.9, 0.1, 0.22, 44 - i * 0.45, 0.1, z));
  }
  group.add(merged(power, basic(0x3fb8cc)), merged(steam, lambert({ color: 0xc47a1c, emissive: 0x3a2405 })));
  return group;
}

function buildConveyors() {
  const belts = []; const rails = []; const legs = []; const rollers = []; const strips = [];
  for (let i = 0; i < 3; i += 1) {
    const z = lineZ(i);
    belts.push(slab(BELT_HALF * 2, 0.25, 2.3, 0, 1.0, z));
    for (const dz of [-1.3, 1.3]) {
      rails.push(slab(BELT_HALF * 2, 0.34, 0.22, 0, 1.12, z + dz));
      strips.push(slab(BELT_HALF * 2, 0.05, 0.08, 0, 1.32, z + dz));
    }
    for (let x = -BELT_HALF + 1; x <= BELT_HALF; x += 6) for (const dz of [-1.1, 1.1]) legs.push(slab(0.25, 0.9, 0.25, x, 0.45, z + dz));
    for (let x = -BELT_HALF; x <= BELT_HALF; x += 1.7) rollers.push(slab(0.14, 0.04, 2.3, x, 1.14, z));
  }
  const group = new THREE.Group();
  group.add(merged(belts, lambert({ color: 0x161e29 })), merged(rails, lambert({ color: 0x8fa3ba })), merged(legs, lambert({ color: 0x4a596b })), merged(rollers, basic(0x3c4b60)), merged(strips, basic(0x59d5e8)));
  return group;
}

export function createWorkshopInterior(workshop) {
  const scene = createSkyScene({ top: PALETTE.night.skyTop, horizon: PALETTE.night.skyLow, fog: false });
  scene.add(new THREE.HemisphereLight(0xd6e8ff, 0x1a2230, 1.7));
  const sun = new THREE.DirectionalLight(0xfff2df, 2.3);
  sun.position.set(30, 55, 35);
  const fill = new THREE.DirectionalLight(0x67c8ff, 1.1);
  fill.position.set(-45, 22, -12);
  const shell = buildShell(workshop);
  scene.add(sun, fill, shell, buildConveyors());

  // 设备按类型分组实例化
  const devices = [];
  workshop.lines.forEach((line, li) => line.devices.forEach((d) => devices.push({ d, li, line: line.code, ...deviceXZ(li, d.no) })));
  const byType = new Map();
  devices.forEach((e) => {
    if (!byType.has(e.d.type)) byType.set(e.d.type, []);
    byType.get(e.d.type).push(e);
  });
  const machineMat = new THREE.MeshPhongNodeMaterial({ vertexColors: true, specular: 0x3a4a60, shininess: 36 });
  for (const [type, list] of byType) {
    const mesh = instanced(machineGeometry(type), machineMat, list.length);
    list.forEach((e, i) => {
      setAt(mesh, i, e.x, 0, e.z, e.side < 0 ? 0 : Math.PI);
      mesh.setColorAt(i, color.setRGB(1, 1, 1));
      e.mesh = mesh;
      e.slot = i;
      e.height = SHAPE_HEIGHT[type] || 4;
    });
    scene.add(mesh);
  }
  const index = new Map(devices.map((e) => [e.d.code, e]));

  // 状态：地垫、接触阴影、机台灯柱、告警脉冲环与光柱
  const n = devices.length;
  const pads = instanced(new THREE.PlaneGeometry(6.6, 5.6).rotateX(-Math.PI / 2), basic(0xffffff, 0.22), n);
  const frames = instanced(new THREE.RingGeometry(3.95, 4.2, 4, 1, Math.PI / 4).rotateX(-Math.PI / 2).scale(1.12, 1, 0.95), basic(0xffffff, 0.95), n);
  const shadows = instanced(new THREE.PlaneGeometry(7.6, 6.2).rotateX(-Math.PI / 2), radial(0x000000, 0.72), n);
  const poles = instanced(new THREE.CylinderGeometry(0.07, 0.07, 1, 6).translate(0, 0.5, 0), lambert({ color: 0x8698ae }), n);
  const lamps = instanced(new THREE.CylinderGeometry(0.24, 0.24, 0.7, 10), basic(0xffffff), n);
  const pulses = instanced(new THREE.RingGeometry(3.2, 3.9, 32).rotateX(-Math.PI / 2), basic(0xffffff, 0.75), n);
  const beamMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  beamMat.opacityNode = oneMinus(uv().y).pow(1.3).mul(0.5);
  const beams = instanced(new THREE.CylinderGeometry(1.5, 2.6, 11, 20, 1, true).translate(0, 5.5, 0), beamMat, n);
  devices.forEach((e, i) => {
    e.lamp = { x: e.x + 2.75, z: e.z + e.side * 2.1, y: e.height + 0.3 };
    setAt(pads, i, e.x, 0.07, e.z);
    setAt(frames, i, e.x, 0.09, e.z);
    setAt(shadows, i, e.x, 0.1, e.z);
    dummy.position.set(e.lamp.x, 0, e.lamp.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, e.lamp.y - 0.32, 1);
    dummy.updateMatrix();
    poles.setMatrixAt(i, dummy.matrix);
    setAt(lamps, i, e.lamp.x, e.lamp.y, e.lamp.z);
    setAt(pulses, i, e.x, 0.12, e.z, 0, 0);
    setAt(beams, i, e.x, 0, e.z, 0, 0);
    e.status = 'RUN';
  });
  pulses.renderOrder = 2;
  beams.renderOrder = 3;
  scene.add(pads, frames, shadows, poles, lamps, pulses, beams);

  // 输送线上移动的在制品
  const PER_LINE = 14;
  const itemGeo = mergeGeometries([slab(2.4, 0.18, 1.7, 0, -0.3, 0), slab(1.7, 0.55, 1.15, -0.1, 0.06, 0), slab(0.7, 0.3, 0.9, 0.2, 0.48, 0)], false);
  const items = instanced(itemGeo, lambert({ color: 0xa9c2da, emissive: 0x11293c }), PER_LINE * 3);
  scene.add(items);
  let travel = 0;
  function moveItems() {
    for (let li = 0; li < 3; li += 1) {
      for (let k = 0; k < PER_LINE; k += 1) {
        const x = ((k * (BELT_HALF * 2 / PER_LINE) + travel * (1 + li * 0.12)) % (BELT_HALF * 2)) - BELT_HALF;
        setAt(items, li * PER_LINE + k, x, 1.55, lineZ(li));
      }
    }
    items.instanceMatrix.needsUpdate = true;
  }
  moveItems();

  // 拾取代理(不可见)
  const hitMat = basic(0xffffff);
  const deviceHits = instanced(new THREE.BoxGeometry(6.4, 1, 5.4), hitMat, n);
  devices.forEach((e, i) => {
    dummy.position.set(e.x, (e.height + 0.4) / 2, e.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, e.height + 0.4, 1);
    dummy.updateMatrix();
    deviceHits.setMatrixAt(i, dummy.matrix);
  });
  deviceHits.visible = false;
  const lineHits = workshop.lines.map((line, li) => {
    const m = new THREE.Mesh(slab(BELT_HALF * 2 + 6, 1.6, 6, 0, 0.8, lineZ(li)), hitMat);
    m.userData.line = line.code;
    m.visible = false;
    return m;
  });
  scene.add(deviceHits, ...lineHits);

  // 选中标记
  const marker = new THREE.Group();
  const markRing = new THREE.Mesh(new THREE.RingGeometry(4.3, 4.8, 48).rotateX(-Math.PI / 2), basic(0x7ce7f2, 0.95));
  markRing.position.y = 0.16;
  // 选中设备沿自身棱边描一圈全息轮廓
  const outlines = new Map();
  const markEdges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicNodeMaterial({ color: 0x9cf4ff, transparent: true, opacity: 0.9 }));
  markEdges.scale.setScalar(1.004);
  // 四角地面角标
  const corners = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) corners.push(slab(1.4, 0.06, 0.18, sx * 3, 0.2, sz * 2.7), slab(0.18, 0.06, 1.4, sx * 3.6, 0.2, sz * 2.1));
  marker.add(merged(corners, basic(0x9cf4ff)));
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(17, 15).rotateX(-Math.PI / 2), radial(0x2bb8d6, 0.5, true));
  pool.position.y = 0.14;
  marker.add(pool, markRing, markEdges);
  marker.visible = false;
  scene.add(marker);

  let focusLine = null;
  let focusDevice = null;
  function placeBeams() {
    devices.forEach((e, i) => setAt(beams, i, e.x, 0, e.z, 0, e.status === 'ALARM' && e.d.code !== focusDevice && (!focusLine || e.line === focusLine) ? 1 : 0));
    beams.instanceMatrix.needsUpdate = true;
  }
  function paintFocus() {
    devices.forEach((e, i) => {
      const dim = focusLine && e.line !== focusLine;
      e.mesh.setColorAt(e.slot, color.setScalar(dim ? 0.3 : 1));
      const hex = STATUS_COLOR[e.status];
      pads.setColorAt(i, color.setHex(hex).multiplyScalar(dim ? 0.3 : e.status === 'RUN' ? 0.55 : 1));
      frames.setColorAt(i, color.setHex(hex).multiplyScalar(dim ? 0.25 : e.status === 'RUN' ? 0.6 : 1));
      lamps.setColorAt(i, color.setHex(hex).multiplyScalar(dim ? 0.3 : 1));
      pulses.setColorAt(i, color.setHex(hex));
      beams.setColorAt(i, color.setHex(hex));
    });
    for (const m of [pads, frames, lamps, pulses, beams]) m.instanceColor.needsUpdate = true;
    byType.forEach((list) => { list[0].mesh.instanceColor.needsUpdate = true; });
    placeBeams();
  }
  paintFocus();

  const boxAround = (x0, x1, z0, z1, h) => new THREE.Box3(new THREE.Vector3(x0, 0, z0), new THREE.Vector3(x1, h, z1));

  return {
    code: workshop.code,
    scene,
    box: boxAround(-HALF_X, HALF_X, -HALF_Z, HALF_Z, 5),
    lineBox(code) {
      const li = workshop.lines.findIndex((l) => l.code === code);
      return boxAround(-BELT_HALF - 1, BELT_HALF + 1, lineZ(li) - 8, lineZ(li) + 8, 5);
    },
    deviceBox(code) {
      const e = index.get(code);
      return boxAround(e.x - 7, e.x + 7, e.z - 5, e.z + 5, e.height + 1.5);
    },
    // 产线标签挂在线头(靠近镜头一侧)
    lineAnchor(code, alongX) {
      const li = workshop.lines.findIndex((l) => l.code === code);
      return new THREE.Vector3(alongX ? BELT_HALF + 1 : -BELT_HALF - 4, 1.5, lineZ(li));
    },
    deviceSide(code) { return index.get(code).side; },
    setDay(on) {
      const palette = PALETTE[on ? 'day' : 'night'];
      Object.entries(shell.userData.tone).forEach(([k, u]) => u.value.setHex(palette[k]));
      scene.userData.setSky(palette.skyTop, palette.skyLow);
    },
    deviceAnchor(code) {
      const e = index.get(code);
      return new THREE.Vector3(e.x, e.height + 0.8, e.z);
    },
    devicePoint(code) {
      const e = index.get(code);
      return new THREE.Vector3(e.x, e.height * 0.5, e.z);
    },
    update(snapshot) {
      let changed = false;
      devices.forEach((e) => {
        const status = snapshot.devices[e.d.code].status;
        if (status !== e.status) { e.status = status; changed = true; }
      });
      if (changed) paintFocus();
    },
    focus(line, device) {
      focusLine = line || null;
      focusDevice = device || null;
      paintFocus();
      const e = device && index.get(device);
      marker.visible = !!e;
      if (e) {
        marker.position.set(e.x, 0, e.z);
        if (!outlines.has(e.d.type)) outlines.set(e.d.type, new THREE.EdgesGeometry(e.mesh.geometry, 35));
        markEdges.geometry = outlines.get(e.d.type);
        markEdges.rotation.y = e.side < 0 ? 0 : Math.PI;
      }
    },
    animate(dt, now) {
      travel += dt * 4;
      moveItems();
      const beat = (now / 1400) % 1;
      devices.forEach((e, i) => {
        const hot = e.status === 'ALARM' || e.status === 'WARN';
        setAt(pulses, i, e.x, 0.12, e.z, 0, hot ? 0.9 + beat * (e.status === 'ALARM' ? 0.75 : 0.35) : 0);
        const blink = e.status === 'ALARM' ? 1.1 + 0.5 * Math.abs(Math.sin(now / 220)) : e.status === 'WARN' ? 1.25 : 1;
        setAt(lamps, i, e.lamp.x, e.lamp.y, e.lamp.z, 0, blink);
      });
      pulses.instanceMatrix.needsUpdate = true;
      lamps.instanceMatrix.needsUpdate = true;
    },
    pick(raycaster) {
      const d = raycaster.intersectObject(deviceHits, false)[0];
      if (d) return { device: devices[d.instanceId].d.code };
      const l = raycaster.intersectObjects(lineHits, false)[0];
      return l ? { line: l.object.userData.line } : null;
    },
    dispose() {
      outlines.forEach((g) => g.dispose());
      scene.traverse((o) => {
        o.geometry?.dispose();
        o.material?.map?.dispose();
        o.material?.dispose?.();
        if (o.isInstancedMesh) o.dispose();
      });
    },
  };
}
