// 13 种设备的简化造型(程序化，顶点色)。原点在设备底面中心，正面朝 +Z，占地约 4.6 x 4 m。
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const C = {
  steel: 0x9fb0c2, light: 0xd5dee8, dark: 0x3a4656, black: 0x141c27, yellow: 0xf2b72c, orange: 0xf08a24,
  blue: 0x3d7fc4, teal: 0x2a9d9a, green: 0x4f9a6a, rust: 0xb0583a, glow: 0xffa436, cyan: 0x67e8f9, red: 0xd9534f, violet: 0x7f77c4,
};

function paint(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) colors.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.deleteAttribute('uv');
  const flat = geo.index ? geo.toNonIndexed() : geo;
  if (flat !== geo) geo.dispose();
  return flat;
}
function place(geo, x, y, z, rx = 0, ry = 0, rz = 0) {
  geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
  return geo;
}
// box(宽,高,深, x, 底面y, z)；cyl(半径,高, x, 底面y, z)
const box = (w, h, d, hex, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => place(paint(new THREE.BoxGeometry(w, h, d), hex), x, y + h / 2, z, rx, ry, rz);
const cyl = (r, h, hex, x = 0, y = 0, z = 0, seg = 14) => place(paint(new THREE.CylinderGeometry(r, r, h, seg), hex), x, y + h / 2, z);
const hcyl = (r, len, hex, x, cy, z, axis = 'x', seg = 16) => place(paint(new THREE.CylinderGeometry(r, r, len, seg), hex), x, cy, z, axis === 'z' ? Math.PI / 2 : 0, 0, axis === 'x' ? Math.PI / 2 : 0);
const dome = (r, hex, x, y, z) => place(paint(new THREE.SphereGeometry(r, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2), hex), x, y, z);
// 两点间的方梁(机器人臂)
function beam(a, b, t, hex) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const dir = to.clone().sub(from);
  const geo = paint(new THREE.BoxGeometry(t, dir.length(), t), hex);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  const mid = from.add(to).multiplyScalar(0.5);
  geo.translate(mid.x, mid.y, mid.z);
  return geo;
}

const SHAPES = {
  PRESS: () => [ // 龙门压力机：床身、立柱、上横梁、滑块
    box(4.4, 1.1, 3.2, C.dark), box(3, 0.35, 2.4, C.steel, 0, 1.1), box(0.8, 3.4, 2.6, C.blue, -1.8, 1.1), box(0.8, 3.4, 2.6, C.blue, 1.8, 1.1),
    box(4.6, 1.3, 3, C.blue, 0, 4.5), box(2.6, 0.9, 2.1, C.light, 0, 2.6), cyl(0.28, 1.1, C.steel, -0.7, 3.5), cyl(0.28, 1.1, C.steel, 0.7, 3.5),
    box(4.62, 0.22, 0.1, C.yellow, 0, 4.7, 1.52), cyl(0.5, 0.6, C.dark, 0, 5.8),
    // 模具、护栏、铭牌与侧面油管
    box(2.2, 0.45, 1.7, C.dark, 0, 1.45), box(1.5, 0.18, 1.2, C.steel, 0, 1.9), box(2.2, 0.3, 1.7, C.dark, 0, 2.3),
    box(0.12, 2.6, 0.12, C.yellow, -1.3, 1.1, 1.4), box(0.12, 2.6, 0.12, C.yellow, 1.3, 1.1, 1.4),
    box(1.5, 0.55, 0.06, C.black, 0, 4.9, 1.53), box(0.9, 0.18, 0.08, C.cyan, 0, 5.08, 1.55),
    cyl(0.09, 3.2, C.light, -2.3, 1.1, -0.7), cyl(0.09, 3.2, C.light, -2.3, 1.1, -1.0), box(0.9, 0.7, 0.9, C.dark, 1.6, 5.8, -0.4)],
  ROBOT: () => [ // 六轴机器人
    box(2.4, 0.25, 2.4, C.yellow), cyl(0.85, 0.7, C.dark, 0, 0.25), cyl(0.65, 0.6, C.orange, 0, 0.95),
    beam([0, 1.4, 0], [-0.5, 3.6, -0.5], 0.62, C.orange), hcyl(0.5, 1.1, C.dark, -0.5, 3.6, -0.5),
    beam([-0.5, 3.6, -0.5], [0.3, 3.9, 1.5], 0.46, C.orange), hcyl(0.34, 0.8, C.dark, 0.3, 3.9, 1.5),
    beam([0.3, 3.9, 1.5], [0.45, 2.8, 2], 0.26, C.steel), box(0.7, 0.18, 0.45, C.dark, 0.45, 2.66, 2)],
  FURNACE: () => [ // 隧道炉/加热炉：拱顶、炉门辉光、烟囱
    box(4.4, 2.1, 3, C.rust), hcyl(1.5, 4.4, C.rust, 0, 2.1, 0, 'x', 20), box(1.4, 1.3, 0.12, C.glow, -0.9, 0.6, 1.52), box(1.4, 1.3, 0.12, C.glow, 0.9, 0.6, 1.52),
    box(0.3, 3.3, 3.1, C.dark, -2.25, 0, 0), box(0.3, 3.3, 3.1, C.dark, 2.25, 0, 0), cyl(0.42, 2.4, C.steel, 1.2, 3.1, -0.5), cyl(0.56, 0.2, C.dark, 1.2, 5.5, -0.5)],
  PUMP: () => [ // 卧式离心泵
    box(4, 0.35, 2.2, C.dark), hcyl(0.85, 1.9, C.teal, -0.75, 1.35, 0), hcyl(0.3, 0.7, C.steel, 0.5, 1.35, 0), hcyl(1.15, 0.8, C.teal, 1.2, 1.55, 0),
    cyl(0.38, 1.7, C.steel, 1.2, 2.4), cyl(0.62, 0.2, C.light, 1.2, 4.1), hcyl(0.38, 0.9, C.steel, 1.95, 1.55, 0), box(1.6, 0.18, 0.5, C.light, -0.75, 2.2, 0),
    box(0.3, 0.7, 1.4, C.dark, -1.2, 0.35), box(0.3, 0.7, 1.4, C.dark, -0.2, 0.35)],
  FAN: () => [ // 蜗壳风机
    box(3.8, 0.3, 2.4, C.dark), hcyl(1.55, 1.3, C.steel, -0.3, 2.1, 0, 'z', 24), hcyl(0.75, 0.25, C.black, -0.3, 2.1, 0.75, 'z'), hcyl(0.22, 0.3, C.yellow, -0.3, 2.1, 0.9, 'z'),
    box(1.2, 2.2, 1.3, C.steel, 0.65, 2.1), box(1.45, 0.25, 1.55, C.light, 0.65, 4.3), hcyl(0.55, 1.1, C.blue, 1.2, 1.0, -0.2, 'z'), box(2, 0.9, 1, C.dark, -0.3, 0.3, -0.2)],
  MACHINE: () => [ // 加工中心：防护罩、观察窗、操作面板
    box(4.4, 0.4, 3, C.dark), box(4.2, 2.8, 2.8, C.light, 0, 0.4), box(2.2, 1.4, 0.1, C.black, -0.6, 1.3, 1.42), box(4.22, 0.3, 2.82, C.blue, 0, 0.55),
    box(0.9, 1.3, 0.35, C.dark, 1.45, 1.2, 1.55), box(0.65, 0.5, 0.08, C.cyan, 1.45, 1.85, 1.75), box(2, 0.7, 1.6, C.steel, -0.4, 3.2, -0.2), box(0.2, 1.4, 0.08, C.steel, 0.65, 1.3, 1.46)],
  CONVEYOR: () => [ // 提升输送段
    box(0.25, 1, 0.25, C.dark, -1.9, 0, -0.8), box(0.25, 1, 0.25, C.dark, -1.9, 0, 0.8), box(0.25, 2.8, 0.25, C.dark, 1.9, 0, -0.8), box(0.25, 2.8, 0.25, C.dark, 1.9, 0, 0.8),
    box(4.8, 0.3, 1.5, C.black, 0, 1.75, 0, 0, 0, 0.42), box(4.9, 0.45, 0.14, C.yellow, 0, 1.85, -0.85, 0, 0, 0.42), box(4.9, 0.45, 0.14, C.yellow, 0, 1.85, 0.85, 0, 0, 0.42),
    hcyl(0.4, 1.7, C.steel, 2.15, 2.92, 0, 'z'), box(0.9, 0.8, 0.9, C.orange, 0.3, 2.3, 0, 0, 0, 0.42)],
  PANEL: () => { // 三联配电柜
    const parts = [box(4.4, 0.25, 1.8, C.dark)];
    for (const x of [-1.45, 0, 1.45]) {
      parts.push(box(1.38, 3.4, 1.5, C.light, x, 0.25), box(1.1, 0.5, 0.08, C.black, x, 2.8, 0.78), box(0.18, 0.18, 0.1, C.green, x - 0.3, 2.95, 0.82),
        box(0.18, 0.18, 0.1, C.yellow, x, 2.95, 0.82), box(0.14, 0.9, 0.12, C.dark, x + 0.45, 1.5, 0.8), box(1.1, 0.08, 0.08, C.dark, x, 1.2, 0.78), box(1.1, 0.08, 0.08, C.dark, x, 1.0, 0.78));
    }
    return parts;
  },
  STATION: () => [ // 检测工位：门架、台面、屏幕
    box(3.6, 0.2, 2, C.steel, 0, 1.3), box(0.2, 1.3, 1.8, C.dark, -1.6), box(0.2, 1.3, 1.8, C.dark, 1.6),
    box(0.25, 3.9, 0.25, C.violet, -2, 0, -0.9), box(0.25, 3.9, 0.25, C.violet, 2, 0, -0.9), box(4.25, 0.35, 0.5, C.violet, 0, 3.9, -0.9), box(0.8, 0.5, 0.8, C.black, 0, 3.4, -0.4),
    box(1.5, 1, 0.12, C.black, -0.8, 1.9, -0.3), box(1.3, 0.8, 0.04, C.cyan, -0.8, 2, -0.23), box(0.1, 0.45, 0.1, C.dark, -0.8, 1.5, -0.3), box(0.9, 0.5, 0.8, C.orange, 0.9, 1.5, 0.2)],
  CHILLER: () => [ // 冷水机组：蒸发器/冷凝器双筒 + 压缩机
    box(4.6, 0.35, 2.8, C.dark), hcyl(0.8, 4.2, C.blue, 0, 1.25, 0.75), hcyl(0.7, 4.2, C.steel, 0, 1.15, -0.85), hcyl(0.84, 0.18, C.light, -2.1, 1.25, 0.75), hcyl(0.84, 0.18, C.light, 2.1, 1.25, 0.75),
    box(1.9, 1.1, 1.5, C.light, -0.6, 2.3, -0.2), hcyl(0.45, 1.3, C.dark, 0.9, 2.75, -0.2), cyl(0.18, 1, C.steel, 1.8, 1.9, 0.75), box(0.7, 1.3, 0.3, C.dark, 1.4, 2.0, -0.8), box(0.5, 0.35, 0.06, C.cyan, 1.4, 2.8, -0.62)],
  COMPRESSOR: () => [ // 空压机箱体 + 立式储气罐
    box(2.8, 2.5, 2.4, C.yellow, -0.8), box(2.82, 0.5, 2.42, C.dark, -0.8), box(1.4, 0.12, 0.08, C.black, -1.2, 1.9, 1.22), box(1.4, 0.12, 0.08, C.black, -1.2, 1.6, 1.22), box(1.4, 0.12, 0.08, C.black, -1.2, 1.3, 1.22),
    box(0.5, 0.4, 0.08, C.cyan, 0.1, 1.7, 1.22), cyl(0.82, 3.3, C.steel, 1.55, 0.5), dome(0.82, C.steel, 1.55, 3.8, 0), cyl(0.5, 0.5, C.dark, 1.55, 0), cyl(0.14, 1.6, C.light, -0.8, 2.5), hcyl(0.14, 2.4, C.light, 0.35, 4.1, 0)],
  REACTOR: () => [ // 立式反应釜 + 搅拌电机
    cyl(0.14, 1.4, C.dark, -1.2, 0, -1.2), cyl(0.14, 1.4, C.dark, 1.2, 0, -1.2), cyl(0.14, 1.4, C.dark, -1.2, 0, 1.2), cyl(0.14, 1.4, C.dark, 1.2, 0, 1.2),
    cyl(1.7, 3, C.light, 0, 1.3, 0, 24), dome(1.7, C.light, 0, 4.3, 0), place(paint(new THREE.SphereGeometry(1.7, 24, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), C.steel), 0, 1.3, 0),
    cyl(1.76, 0.2, C.teal, 0, 2, 0, 24), cyl(1.76, 0.2, C.teal, 0, 3.6, 0, 24), cyl(0.45, 0.9, C.blue, 0, 5.8), cyl(0.3, 0.4, C.dark, 0, 6.7), hcyl(0.18, 1.6, C.steel, 2.1, 3.4, 0), cyl(0.18, 3.4, C.steel, 2.9, 0)],
  HYDRAULIC: () => [ // 液压站：油箱、电机泵、蓄能器
    box(4.2, 0.2, 2.6, C.dark), box(3.8, 1.5, 2.2, C.green, 0, 0.2), box(3.9, 0.14, 2.3, C.dark, 0, 1.7),
    cyl(0.45, 1.3, C.blue, -1.1, 1.84, 0.2), cyl(0.3, 0.3, C.dark, -1.1, 3.14, 0.2), cyl(0.45, 1.3, C.blue, 0.1, 1.84, 0.2), cyl(0.3, 0.3, C.dark, 0.1, 3.14, 0.2),
    cyl(0.32, 2.1, C.red, 1.4, 1.84, -0.5), dome(0.32, C.red, 1.4, 3.94, -0.5), hcyl(0.1, 2.6, C.steel, 0.1, 2.3, -0.5), box(0.5, 0.5, 0.12, C.light, 1.5, 2.2, 0.9)],
};
export const SHAPE_HEIGHT = { PRESS: 6.4, ROBOT: 4.2, FURNACE: 5.7, PUMP: 4.3, FAN: 4.6, MACHINE: 3.9, CONVEYOR: 3.4, PANEL: 3.7, STATION: 4.3, CHILLER: 3.4, COMPRESSOR: 4.6, REACTOR: 7.1, HYDRAULIC: 4.2 };

export function machineGeometry(type) {
  const parts = (SHAPES[type] || SHAPES.MACHINE)();
  // 每台设备前右角的操作台
  parts.push(box(0.5, 0.08, 0.4, C.dark, 2.55, 0, 1.95), box(0.12, 1.05, 0.12, C.steel, 2.55, 0.08, 1.95), box(0.62, 0.46, 0.16, C.dark, 2.55, 1.05, 1.95, -0.35), box(0.46, 0.3, 0.03, C.cyan, 2.55, 1.13, 2.04, -0.35));
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  // 假环境光遮蔽：贴地部分压暗、顶部提亮，让机台立得起来
  const pos = merged.attributes.position;
  const color = merged.attributes.color;
  for (let i = 0; i < pos.count; i += 1) {
    const k = 0.55 + 0.55 * Math.min(1, Math.max(0, pos.getY(i)) / 3.2);
    color.setXYZ(i, color.getX(i) * k, color.getY(i) * k, color.getZ(i) * k);
  }
  return merged;
}
