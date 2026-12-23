// L1 园区鸟瞰(夜景)。全部普通建筑合并为 1 次绘制；5 个车间单独着色并加地面光环与光柱。
import * as THREE from 'three/webgpu';
import {
  abs, attribute, clamp, dot, float, floor, fract, fwidth, length, max, mix, normalWorld, oneMinus,
  positionView, positionWorld, sin, smoothstep, step, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildingMeta, pickWorkshopBuildings, projectCampus, robustFrame } from './campus-layout.js';
import { STATUS_COLOR } from '../data/format.js';

export const HEIGHT_SCALE = 2.2; // 鸟瞰时适当拔高，仅影响显示，详情面板给真实高度

const col = (hex) => uniform(new THREE.Color(hex));

function buildingMaterial(day, { wallLo, wallHi, roofLo, roofHi, density, warm, skylight = 0 }) {
  const m = new THREE.MeshBasicNodeMaterial();
  const n = normalWorld;
  const roof = step(0.5, n.y);
  const h = clamp(positionWorld.y.div(60), 0, 1);
  const light = clamp(dot(n, vec3(-0.45, 0.6, 0.66)), 0, 1);
  const seed = attribute('aSeed', 'float');

  const nightWall = mix(col(wallLo), col(wallHi), h).mul(light.mul(0.95).add(0.5));
  const nightRoof = mix(col(roofLo), col(roofHi), h).mul(seed.mul(0.55).add(0.72));
  const dayWall = mix(vec3(0.17, 0.21, 0.28), vec3(0.34, 0.4, 0.49), h).mul(light.mul(0.8).add(0.55));
  const dayRoof = vec3(0.5, 0.55, 0.62).mul(seed.mul(0.25).add(0.86));

  // 亮灯窗户：沿墙面方向分格，远处退化为均匀微光避免闪烁
  const u = positionWorld.x.mul(abs(n.z)).add(positionWorld.z.mul(abs(n.x)));
  const cell = vec2(u.div(11), positionWorld.y.div(8));
  const f = fract(cell);
  const pane = step(0.16, f.x).mul(step(f.x, 0.8)).mul(step(0.26, f.y)).mul(step(f.y, 0.78));
  const id = floor(cell);
  const rnd = fract(sin(id.x.mul(12.9898).add(id.y.mul(78.233)).add(seed.mul(37.7))).mul(4375.85));
  const lit = pane.mul(step(oneMinus(float(density)), rnd)).mul(rnd.mul(0.6).add(0.55));
  const near = clamp(float(7000).sub(length(positionView)).div(3500), 0, 1);
  const glow = mix(float(density * 0.3), lit.mul(1.25), near);
  // 暖白为主，夹少量冷白
  const tone = mix(col(warm), col(0xbfe3ff), step(0.82, fract(rnd.mul(7.31))));
  const windows = tone.mul(glow).mul(oneMinus(roof));

  // 车间屋面天窗带：夜里透出室内灯光
  const stripe = step(0.62, fract(positionWorld.x.add(positionWorld.z).div(17))).mul(roof).mul(skylight);
  const night = mix(nightWall, nightRoof, roof).add(windows);
  const lightsOn = mix(night, col(0xc8f6ff), stripe.mul(0.75));
  const teal = mix(vec3(0.012, 0.16, 0.22), vec3(0.03, 0.36, 0.45), roof).mul(light.mul(0.5).add(0.8));
  const dayColor = skylight > 0 ? mix(teal, vec3(0.55, 0.85, 0.9), stripe.mul(0.5)) : mix(dayWall, dayRoof, roof);
  m.colorNode = mix(lightsOn, dayColor, day);
  return m;
}

// 径向柔光：光斑、路灯
function glowMaterial(color, strength, power = 2) {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  m.colorNode = color;
  m.opacityNode = oneMinus(clamp(length(uv().sub(0.5)).mul(2), 0, 1)).pow(power).mul(strength);
  return m;
}

function extrude(meta, height, seed) {
  const shape = new THREE.Shape();
  meta.ring.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  geo.deleteAttribute('uv');
  geo.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count).fill(seed), 1));
  return geo;
}

function roofEdges(list, out) {
  for (const [meta, height] of list) {
    const ring = meta.ring;
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      out.push(a[0], height + 0.3, a[1], b[0], height + 0.3, b[1]);
    }
  }
  return out;
}

function lineSegments(positions, color, opacity, day, dayColor) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicNodeMaterial({ transparent: true, depthWrite: false });
  mat.colorNode = mix(col(color), col(dayColor), day);
  mat.opacityNode = float(opacity);
  return new THREE.LineSegments(geo, mat);
}

const ROAD_STYLE = {
  motorway: [26, 0x6e5c34, 3], trunk: [24, 0x6e5c34, 3], primary: [20, 0x5d533a, 2],
  secondary: [15, 0x3d5878, 2], tertiary: [12, 0x324b68, 1], residential: [8, 0x2a405e, 0],
  unclassified: [8, 0x2a405e, 0], living_street: [7, 0x2a405e, 0], service: [5, 0x23344c, 0],
};

function buildRoads(features, project, frame, day) {
  const pos = [];
  const color = [];
  const line = []; // 主干道中心的暖色车流光带
  const lampPos = [];
  const lampUv = [];
  const c = new THREE.Color();
  const quad = (target, ax, az, bx, bz, cx, cz, dx, dz, y) => target.push(ax, y, az, bx, y, bz, cx, y, cz, bx, y, bz, dx, y, dz, cx, y, cz);
  const lamp = (x, z, r) => {
    if (Math.hypot(x - frame.x, z - frame.z) > frame.r * 1.7) return;
    quad(lampPos, x - r, z - r, x - r, z + r, x + r, z - r, x + r, z + r, 1.6);
    lampUv.push(0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 0);
  };
  for (const f of features) {
    if (f.geometry?.type !== 'LineString') continue;
    const [width, hex, rank] = ROAD_STYLE[f.properties?.highway] || ROAD_STYLE.service;
    c.setHex(hex);
    const pts = f.geometry.coordinates.map(([lon, lat]) => project(lon, lat));
    const y = 0.5 + rank * 0.12;
    let carry = 0;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len < 0.1) continue;
      const ux = (x2 - x1) / len; const uz = (z2 - z1) / len;
      const nx = -uz * width * 0.5; const nz = ux * width * 0.5;
      const ex = ux * width * 0.3; const ez = uz * width * 0.3; // 端头外延补拐角缝
      quad(pos, x1 - ex + nx, z1 - ez + nz, x1 - ex - nx, z1 - ez - nz, x2 + ex + nx, z2 + ez + nz, x2 + ex - nx, z2 + ez - nz, y);
      for (let k = 0; k < 6; k += 1) color.push(c.r, c.g, c.b);
      if (rank >= 2) quad(line, x1 + nx * 0.14, z1 + nz * 0.14, x1 - nx * 0.14, z1 - nz * 0.14, x2 + nx * 0.14, z2 + nz * 0.14, x2 - nx * 0.14, z2 - nz * 0.14, y + 0.15);
      // 路灯：主干道两侧、次级路单侧、支路隔得更远更小
      const gap = rank >= 1 ? 55 : 110;
      for (let d = gap - carry; d < len; d += gap) {
        const bx = x1 + ux * d; const bz = z1 + uz * d;
        lamp(bx + nx * 1.25, bz + nz * 1.25, rank >= 1 ? 10 : 7);
        if (rank >= 2) lamp(bx - nx * 1.25, bz - nz * 1.25, 10);
      }
      carry = (carry + len) % gap;
    }
  }
  const group = new THREE.Group();
  const flat = (positions) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return geo;
  };
  if (pos.length) {
    const geo = flat(pos);
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(color, 3));
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    const base = attribute('aColor', 'vec3');
    mat.colorNode = mix(base, base.mul(0.3).add(vec3(0.74, 0.76, 0.8)), day);
    group.add(new THREE.Mesh(geo, mat));
  }
  if (line.length) {
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    mat.colorNode = vec3(1.0, 0.68, 0.28);
    mat.opacityNode = oneMinus(day).mul(0.55);
    group.add(new THREE.Mesh(flat(line), mat));
  }
  if (lampPos.length) {
    const geo = flat(lampPos);
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(lampUv, 2));
    group.add(new THREE.Mesh(geo, glowMaterial(vec3(1.0, 0.68, 0.3), oneMinus(day), 1.7)));
  }
  return group;
}

function buildGround(frame, day) {
  const geo = new THREE.PlaneGeometry(60000, 60000);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicNodeMaterial();
  const p = positionWorld.xz;
  const d = length(p.sub(vec2(frame.x, frame.z))).div(frame.r);
  const night = mix(col(0x101c2e), col(0x060a12), smoothstep(0.15, 1.7, d));
  const day0 = mix(col(0xb9c4d1), col(0x9dabbb), smoothstep(0.1, 1.5, d));
  const g = p.div(160);
  const w = fwidth(g);
  const dist = abs(fract(g.sub(0.5)).sub(0.5)).div(w);
  const grid = clamp(oneMinus(dist.x.min(dist.y)), 0, 1).mul(oneMinus(clamp(max(w.x, w.y).mul(5), 0, 1))).mul(oneMinus(smoothstep(0.5, 1.6, d)));
  mat.colorNode = mix(night, day0, day).add(vec3(0.012, 0.036, 0.055).mul(grid));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = -0.4;
  mesh.name = 'ground';
  return mesh;
}

function beacon(anchor, radius, tint) {
  const group = new THREE.Group();
  const flat = (geo, mat, y) => {
    const mesh = new THREE.Mesh(geo.rotateX(-Math.PI / 2), mat);
    mesh.position.set(anchor.x, y, anchor.z);
    return mesh;
  };
  // 厂区地坪：比周围亮一档，把车间从街区里托出来
  const yard = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  yard.colorNode = vec3(0.07, 0.2, 0.27);
  yard.opacityNode = float(0.74).mul(oneMinus(length(uv().sub(0.5)).mul(1.1)));
  const ringMat = (opacity) => {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.colorNode = tint;
    m.opacityNode = float(opacity);
    return m;
  };
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 7, 150, 12, 1, true), ringMat(1));
  beam.material.blending = THREE.AdditiveBlending;
  beam.material.opacityNode = oneMinus(uv().y).pow(1.6).mul(0.55);
  beam.position.set(anchor.x, anchor.y + 75, anchor.z);
  group.add(
    flat(new THREE.CircleGeometry(radius * 1.14, 72), yard, 0.9),
    flat(new THREE.PlaneGeometry(radius * 3.4, radius * 3.4), glowMaterial(tint, 0.2, 1.4), 1.4),
    flat(new THREE.RingGeometry(radius * 1.14, radius * 1.19, 96), ringMat(0.92), 1.9),
    beam,
  );
  return group;
}

export function buildCampus({ buildings: buildingGeo, roads: roadGeo, site }) {
  const features = (buildingGeo?.features || []).filter((f) => f.geometry?.type === 'Polygon');
  if (features.length < 5) throw new Error('园区建筑数据为空');
  const project = projectCampus(features);
  const meta = buildingMeta(features, project);
  const frame = robustFrame(meta);
  const picked = pickWorkshopBuildings(meta, frame);
  const day = uniform(0);
  const group = new THREE.Group();
  group.name = 'campus';

  // 占地最大的建筑给负荷占比最大的车间
  const byShare = [...site.workshops].sort((a, b) => b.share - a.share || a.index - b.index);
  const pickedSet = new Set(picked);

  const ordinary = meta.filter((m) => !pickedSet.has(m));
  const geos = [];
  const faceOwner = []; // 合并网格顶点区间 → 建筑
  let offset = 0;
  const edges = [];
  for (const m of ordinary) {
    const height = m.height * HEIGHT_SCALE;
    const geo = extrude(m, height, ((m.index * 0.6180339) % 1));
    offset += geo.attributes.position.count;
    faceOwner.push([offset, m]);
    geos.push(geo);
    edges.push([m, height]);
  }
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  const mass = new THREE.Mesh(merged, buildingMaterial(day, { wallLo: 0x101d30, wallHi: 0x33527a, roofLo: 0x1d304c, roofHi: 0x44658f, density: 0.34, warm: 0xffbe6a }));
  mass.name = 'buildings';
  group.add(mass);
  group.add(lineSegments(roofEdges(edges, []), 0x5ea6da, 0.46, day, 0x56616e));

  const wsMaterial = buildingMaterial(day, { wallLo: 0x0f4a63, wallHi: 0x23a0ba, roofLo: 0x177f97, roofHi: 0x2bb4c8, density: 0.72, warm: 0xfff0c2, skylight: 1 });
  const workshops = picked.map((m, i) => {
    const workshop = byShare[i];
    const height = Math.max(52, m.height * HEIGHT_SCALE * 1.6);
    const mesh = new THREE.Mesh(extrude(m, height, 0.5), wsMaterial);
    mesh.userData = { workshop: workshop.code };
    const roofPoint = new THREE.Vector3(m.x, height, m.z);
    const anchor = new THREE.Vector3(m.x, height + 45, m.z); // 标签悬在屋顶上方，不盖住厂房
    const tint = col(STATUS_COLOR.RUN);
    const radius = Math.max(55, m.radius);
    const outline = lineSegments(roofEdges([[m, height]], []), 0xc8fbff, 1, day, 0x0b6b80);
    group.add(mesh, outline, beacon(roofPoint, radius, tint));
    return { code: workshop.code, name: workshop.name, meta: m, mesh, outline, anchor, height, radius, tint };
  }).sort((a, b) => a.code.localeCompare(b.code));

  group.add(buildRoads(roadGeo?.features || [], project, frame, day));
  group.add(buildGround(frame, day));

  // 默认取景：以 5 个车间为主体
  const wsBox = new THREE.Box3();
  workshops.forEach((w) => {
    wsBox.expandByPoint(new THREE.Vector3(w.meta.x - w.radius, 0, w.meta.z - w.radius));
    wsBox.expandByPoint(new THREE.Vector3(w.meta.x + w.radius, w.height + 40, w.meta.z + w.radius));
  });

  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.9);
  const point = new THREE.Vector3();
  let highlight = null;
  const clearHighlight = () => {
    if (!highlight) return;
    group.remove(highlight);
    highlight.geometry.dispose();
    highlight.material.dispose();
    highlight = null;
  };

  return {
    group,
    meta,
    frame,
    workshops,
    box: wsBox,
    workshopByCode: new Map(workshops.map((w) => [w.code, w])),
    isWorkshopBuilding: (m) => pickedSet.has(m),
    setDay(on) { day.value = on ? 1 : 0; },
    // 海报是静态画面：不带某一刻的告警色，统一用主题青；厂房再拔高一些
    showcase() {
      workshops.forEach((w) => {
        w.tint.value.setHex(0x67e8f9);
        w.mesh.scale.y = w.outline.scale.y = 1.7;
      });
    },
    update(snapshot) {
      workshops.forEach((w) => w.tint.value.setHex(STATUS_COLOR[snapshot.workshops[w.code].status]));
    },
    pick(raycaster) {
      const hit = raycaster.intersectObjects([mass, ...workshops.map((w) => w.mesh)], false)[0];
      if (!hit) {
        // 没点中建筑时，状态环以内的地面也算点中车间(手机上厂房只有几毫米)
        if (!raycaster.ray.intersectPlane(ground, point)) return null;
        const near = workshops.find((w) => Math.hypot(point.x - w.meta.x, point.z - w.meta.z) <= w.radius * 1.19);
        return near ? { workshop: near.code } : null;
      }
      if (hit.object.userData.workshop) return { workshop: hit.object.userData.workshop };
      const vertex = hit.face.a;
      let lo = 0; let hi = faceOwner.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (vertex < faceOwner[mid][0]) hi = mid; else lo = mid + 1;
      }
      return { building: faceOwner[lo][1].index };
    },
    highlight(index) {
      clearHighlight();
      const m = meta[index];
      if (!m || pickedSet.has(m)) return;
      const geo = extrude(m, m.height * HEIGHT_SCALE + 1.5, 0);
      const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
      mat.colorNode = vec3(1.0, 0.78, 0.3);
      mat.opacityNode = float(0.75);
      highlight = new THREE.Mesh(geo, mat);
      group.add(highlight);
    },
  };
}
