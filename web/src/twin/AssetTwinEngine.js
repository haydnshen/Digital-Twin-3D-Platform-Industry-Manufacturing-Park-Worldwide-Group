/**
 * AssetTwinEngine.js —— 静态为基 · 动态可调 · 开放融合 的数字孪生核心引擎
 * ===========================================================================
 * 设计哲学（用户思路）：
 *   静态 CAD 切片(本流水线产出) = 永远在线的「底图层」，无需后端即可秒开；
 *   后端 uploaded-models / 供应商 glb / 传感器 / 专题图层 = 可热替换的「活层」，
 *   通过「统一资产身份注册表(UAIR)」拧成同一个对象 —— 任一层升级都不中断数据流。
 *
 * 与现有 web/ 平台的有机融合：
 *   · 产出规范 env 契约 {group, buildings, batched, bbox, counts}，契合 main.js 的
 *     applyAssetTree 热替换 —— 拾取/搜索/槽位绑定零改动接管 CAD 对象。
 *   · 复用现有 materials(clay/xray)、alarmFlasher、createModelLoader、
 *     FactoryCoreSchema.assetSlots/instanceMap、TOPIC_LAYER_DEFS。
 *   · 消费本流水线的静态 JSON：/models/asset_tree_core.json + zone_<uid>.json
 *     + device_routes.json + asset_identity_crosswalk.json。
 *
 * 数据 schema(由 twin_oop_slicer.py 产出，已验证)：
 *   core  = { campus, thematic_layers[{tag,canonical,title}], asset_types{id->{layer,block,tags}},
 *             buildings[{uid,name,discipline,bbox,floors,device_count,zone_files}], zone_manifest, ... }
 *   zone  = { building_uid, part, sources[], layers[],
 *             geometry[{t:'line'|'poly', s, l, p:[[x,y,z],...], r?}],
 *             instances[[ati, s, [x,y,z], rot|null, scl|null]],
 *             devices[{uid, ati, s, t:[x,y,z], rot, scl, tags, floor, glb}] }
 *
 * Author: 工业数字孪生架构 (twin_oop_slicer.py 流水线部署)
 */
import * as THREE from 'three/webgpu';
import { createClayMaterial } from '../materials/clayMaterial.js';
import { createXrayMaterial } from '../materials/xrayMaterial.js';
import { TOPIC_LAYER_DEFS } from '../data/topic-layer-data.js';
import { FactoryCoreSchema } from '../data/schema.js';

// 绝对根路径：dev(vite 把 public/ serve 在根) 与 prod(nginx root /app/web-dist) 都稳定，
// 彻底避开 base:'./' 的相对解析在隧道子路径/客户端路由下误解析 → SPA fallback 成 index.html 的坑。
const MODELS_BASE = '/models/';

// 用户命名 ↔ 现有平台 canonical 双向桥接
const USER_TO_CANONICAL = { Power: 'ELECTRICAL', HeatNet: 'THERMAL', Energy: 'ENERGY', Safety: 'SAFETY' };
const CANONICAL_TO_USER = Object.fromEntries(Object.entries(USER_TO_CANONICAL).map(([u, c]) => [c, u]));
const ALARM_COLOR = 0xf43f5e;
const CLAMP_M = 5000;            // 离群楼宇 bbox 钳制阈值(米)
const MAX_PTS_PER_GEO = 600;     // 单几何元素点数上限(防爆内存)

// ---- 语义化实体生成：图层语义 / 设备基元 / 专题色 / 高程 ----
const WALL_HEIGHT = 4.0;         // 墙/结构默认挤压高(米) — CAD 为 2D 平面图(Y≈0)，靠固定高程立起
const WALL_THICK = 0.22;
const COL_SIZE = [0.5, 4.0, 0.5];
const MIN_WALL_LEN = 0.3;        // 过滤 CAD 碎线/填充
const TAG_COLOR = { Power: 0x4ade80, HeatNet: 0xf59e0b, Energy: 0x38bdf8, Safety: 0xf43f5e };
const STRUCT_COLOR = 0x3a424c;   // 深灰工业半哑光(墙/柱/楼板)
const LINE_COLOR = 0x6b7785;     // 电缆/桥架/管道开放线(降透明)

function layerSemantic(name) {
  const n = (name || '').toUpperCase();
  if (/WALL|墙/.test(n)) return 'WALL';
  if (/COL|COLUMN|PILLAR|柱/.test(n)) return 'COLUMN';
  if (/BEAM|SLAB|STRUCT|FRAME|梁|板|结构/.test(n)) return 'STRUCT';
  if (/ROOM|空间|房/.test(n)) return 'ROOM';
  if (/EQUIP|DEVICE|设备/.test(n)) return 'EQUIPMENT';
  if (/PIPE|TUBE|CABLE|TRAY|CONDUIT|DUCT|管|桥架/.test(n)) return 'PIPING';
  return 'OTHER';
}
function isClosedRing(p) {
  if (!p || p.length < 3) return false;
  const a = p[0], b = p[p.length - 1];
  return Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.05 && Math.abs(a[2] - b[2]) < 0.05;
}
function devicePrimitive(block) {
  const b = (block || '').toUpperCase();
  if (/COL|COLUMN|PILLAR/.test(b)) return { kind: 'box', size: COL_SIZE };
  if (/PUMP|MOTOR|COMPRESS|HE\d|TANK|VESSEL|DRUM|COOL|CHILL/.test(b)) return { kind: 'cyl', size: [0.7, 1.8, 0.7] };
  if (/VALVE/.test(b)) return { kind: 'box', size: [0.5, 0.6, 0.5] };
  if (/PANEL|MCC|SWITCH|CAB|BOX|GEAR|CABINET/.test(b)) return { kind: 'box', size: [1.3, 1.9, 0.55] };
  if (/TRANSFORM|SUBSTAT|INVERTER/.test(b)) return { kind: 'box', size: [1.6, 1.9, 1.3] };
  return { kind: 'box', size: [0.9, 1.3, 0.9] };
}
function primaryTag(tags) { return (tags && tags.length) ? tags[0] : null; }
function clampV(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/**
 * @param {Object} opts
 * @param {THREE.Scene} opts.scene
 * @param {Object} [opts.renderer]            传给 GLTFLoader 以支持 KTX2
 * @param {Object} [opts.modelLoader]         createModelLoader() 的实例(复用 DRACO/Basis)
 * @param {Object} [opts.alarmFlasher]        createAlarmFlasher(scene) 实例(建筑/Group 告警)
 * @param {Object} [opts.topicLayers]         createTopicLayerController() 实例(专题桥接)
 */
export function createAssetTwinEngine(opts = {}) {
  const { scene, renderer, modelLoader } = opts;
  let alarmFlasher = opts.alarmFlasher || null;
  let topicLayers = opts.topicLayers || null;

  /** 延后接线：平台 alarmFlasher/topicLayers 在 bootstrap 之后才创建。 */
  function attach(d = {}) {
    if (d.alarmFlasher !== undefined) alarmFlasher = d.alarmFlasher;
    if (d.topicLayers !== undefined) topicLayers = d.topicLayers;
  }

  // ---- 运行时状态 ----
  let core = null;
  let root = null;                       // THREE.Group 'cad-env'
  const buildingGroups = new Map();      // uid -> THREE.Group
  const buildings = [];                  // env.buildings：可拾取占位 mesh[]
  const byUid = new Map();               // UAIR: uid -> descriptor|Object3D
  const byAssetCode = new Map();         // assetCode -> uid(别名)
  const loadedZones = new Set();
  const activeLayers = new Set();        // 当前开启的专题 tag(Power/HeatNet/...)
  const pulses = new Map();              // uid -> {until, baseColor, batched?, iid?}
  let highlightMat = null;
  let clayBase = null;

  // ---------- 工具 ----------
  async function fetchJson(url) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`fetch ${url} -> ${r.status}`);
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('json')) {
      const body = await r.text();
      throw new Error(`[twin] ${url} 返回非 JSON (${ct}) — 多半被 SPA fallback 成 index.html：${body.slice(0, 80)}`);
    }
    return r.json();
  }

  function v3(a) { return new THREE.Vector3(a[0], a[1], a[2]); }

  function spanOk(bb) {
    // 判定楼宇 bbox 是否为离群(任一维跨度 > CLAMP)
    const d = (i) => Math.abs(bb[1][i] - bb[0][i]);
    return d(0) < CLAMP_M && d(1) < CLAMP_M && d(2) < CLAMP_M;
  }

  function clampBbox(bb) {
    if (spanOk(bb)) return bb;
    // 离群：以中心为原点收缩到合理尺寸
    const c = [(bb[0][0] + bb[1][0]) / 2, (bb[0][1] + bb[1][1]) / 2, (bb[0][2] + bb[1][2]) / 2];
    return [[c[0] - 25, c[1] - 5, c[2] - 25], [c[0] + 25, c[1] + 25, c[2] + 25]];
  }

  function robustCampusBbox(bs) {
    // 聚合非离群楼宇的 bbox(剔除极端参照实体撑大的全局框)
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity], n = 0;
    for (const b of bs) {
      if (!spanOk(b.bbox)) continue;
      const cb = clampBbox(b.bbox);
      for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], cb[0][i]); mx[i] = Math.max(mx[i], cb[1][i]); }
      n++;
    }
    if (!n) return null;
    return [mn, mx];
  }

  function bboxMesh(bbRaw, b) {
    const bb = clampBbox(bbRaw);
    const min = v3(bb[0]), max = v3(bb[1]);
    const size = new THREE.Vector3().subVectors(max, min);
    const center = new THREE.Vector3().addVectors(min, max).multiplyScalar(0.5);
    const sx = Math.max(size.x, 0.5), sy = Math.max(size.y, 0.5), sz = Math.max(size.z, 0.5);
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const mesh = new THREE.Mesh(geo, clayBase.clone());
    mesh.position.copy(center);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData = {
      level: 'L1', kind: 'building', assetCode: b.uid, name: b.name,
      discipline: b.discipline, twin: true, tags: [], placeholder: true,
    };
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: 0x63e3eb, transparent: true, opacity: 0.55 }));
    mesh.add(edges);
    return mesh;
  }

  // ---------- UAIR 统一资产身份 ----------
  function registerUid(uid, descriptor) {
    byUid.set(uid, descriptor);
    // 同步写入现有平台的全局 assetSlots，使搜索/槽位绑定/拾取一致
    try {
      const obj = descriptor.object || (descriptor.group);
      if (obj) {
        FactoryCoreSchema.assetSlots.set(uid, {
          kind: descriptor.kind || 'device', object: obj,
          instanceId: descriptor.instanceId, batched: descriptor.batched,
          name: descriptor.name || uid, type: descriptor.type, twinAlias: true,
        });
      }
    } catch (_) { /* 平台未就绪时静默 */ }
  }

  function aliasAssetCode(assetCode, uid) {
    byAssetCode.set(assetCode, uid);
    try {
      const slot = FactoryCoreSchema.assetSlots.get(uid);
      if (slot) FactoryCoreSchema.assetSlots.set(assetCode, { ...slot, aliasOf: uid });
    } catch (_) {}
  }

  /**
   * 统一解析：接受 path-UID / 后端 assetCode / glb 路径 / 设备 uid → 返回运行时对象描述。
   */
  function resolveAsset(anyId) {
    if (!anyId) return null;
    const id = String(anyId);
    if (byUid.has(id)) return byUid.get(id);
    if (byAssetCode.has(id)) return byUid.get(byAssetCode.get(id));
    // glb 路径 → 反查 crosswalk uid
    if (id.endsWith('.glb')) {
      for (const [uid, d] of byUid) {
        if (d.glb === id || d.path_uid === id.replace(/\.glb$/, '')) return d;
      }
    }
    return null;
  }

  // ---------- L1：构建园区底图(建筑占位) ----------
  async function build() {
    core = await fetchJson(`${MODELS_BASE}asset_tree_core.json`);
    clayBase = createClayMaterial(0x9fb0bb);
    highlightMat = createXrayMaterial(0x67e8f9, 0.5);
    root = new THREE.Group();
    root.name = 'cad-env';

    for (const b of core.buildings) {
      const g = new THREE.Group();
      g.name = b.uid;
      g.userData = { level: 'L1', kind: 'building-group', assetCode: b.uid, name: b.name, twin: true };
      const mesh = bboxMesh(b.bbox, b);
      g.add(mesh);
      g.position.set(0, 0, 0); // 坐标已是园区绝对坐标
      root.add(g);
      buildingGroups.set(b.uid, g);
      buildings.push(mesh);
      registerUid(b.uid, { kind: 'building', object: mesh, group: g, name: b.name, uid: b.uid, tags: [] });
    }
    scene.add(root);

    const rb = robustCampusBbox(core.buildings);
    const bbox = rb ? new THREE.Box3(v3(rb[0]), v3(rb[1])) : null;
    return {
      group: root, buildings, batched: null, bbox,
      counts: { buildings: buildings.length, devices: 0 },
    };
  }

  function getBuildingBbox(uid) {
    const b = core && core.buildings.find((x) => x.uid === uid);
    if (!b) return null;
    const cb = clampBbox(b.bbox);
    return new THREE.Box3(v3(cb[0]), v3(cb[1]));
  }

  // ---------- L2/L3：聚焦楼宇 → 惰性加载 zone，建真实几何 + 设备 ----------
  async function focusBuilding(uid) {
    const b = core && core.buildings.find((x) => x.uid === uid);
    if (!b) return null;
    const g = buildingGroups.get(uid);
    if (!g) return null;
    // 标记占位框已展开；隐藏 L1 占位盒，让真实墙体/设备显露
    g.userData.expanded = true;
    g.children.forEach((c) => { if (c.userData && c.userData.placeholder) c.visible = false; });

    for (const zf of b.zone_files) {
      if (loadedZones.has(zf)) continue;
      let zone;
      try {
        zone = await fetchJson(`${MODELS_BASE}${zf}`);
      } catch (e) {
        console.warn('[twin] zone 加载失败', zf, e);
        continue;
      }
      loadedZones.add(zf);
      buildZoneInto(g, zone, b);
    }
    applyThematicToGroup(g);
    return g;
  }

  function buildZoneInto(group, zone, b) {
    const layers = zone.layers || [];
    const geo = zone.geometry || [];

    // ---- 语义分桶：墙线/柱线 → 实心结构盒；其余开放线 → 半透明线缆 ----
    const structBoxes = []; // {cx,cz,angle,size:[sx,sy,sz]}
    const openPos = [];
    for (const g of geo) {
      const sem = layerSemantic(layers[g.l]);
      const p = (g.p || []).slice(0, MAX_PTS_PER_GEO);
      if (p.length === 2 && (sem === 'WALL' || sem === 'STRUCT' || sem === 'ROOM')) {
        const dx = p[1][0] - p[0][0], dz = p[1][2] - p[0][2];
        const len = Math.hypot(dx, dz);
        if (len >= MIN_WALL_LEN) {
          structBoxes.push({ cx: (p[0][0] + p[1][0]) / 2, cz: (p[0][2] + p[1][2]) / 2,
            angle: Math.atan2(-dz, dx), size: [len, WALL_HEIGHT, WALL_THICK] });
        }
      } else if (p.length === 2 && sem === 'COLUMN') {
        structBoxes.push({ cx: p[0][0], cz: p[0][2], angle: 0, size: COL_SIZE });
      } else {
        if (p.length === 2) openPos.push(...p[0], ...p[1]);
        else for (let i = 0; i < p.length - 1; i++) openPos.push(...p[i], ...p[i + 1]);
      }
    }

    // ① 实心结构(墙+柱)：单个 InstancedMesh，深灰工业半哑光，基座落地
    if (structBoxes.length) {
      const mat = new THREE.MeshStandardMaterial({ color: STRUCT_COLOR, metalness: 0.35, roughness: 0.78 });
      const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, structBoxes.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pos = new THREE.Vector3();
      const Y = new THREE.Vector3(0, 1, 0);
      structBoxes.forEach((wb, i) => {
        q.setFromAxisAngle(Y, wb.angle);
        s.set(wb.size[0], wb.size[1], wb.size[2]);
        pos.set(wb.cx, wb.size[1] / 2, wb.cz);
        m.compose(pos, q, s);
        im.setMatrixAt(i, m);
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = im.receiveShadow = true;
      im.userData = { kind: 'structure', building: b.uid, twin: true, tags: ['Structure'] };
      im.name = `${b.uid}__walls`;
      group.add(im);
    }

    // ② 开放线(电缆/桥架/管道/标注)：半透明 LineSegments，让实体凸显
    if (openPos.length) {
      const ggeo = new THREE.BufferGeometry();
      ggeo.setAttribute('position', new THREE.Float32BufferAttribute(openPos, 3));
      const lines = new THREE.LineSegments(
        ggeo, new THREE.LineBasicMaterial({ color: LINE_COLOR, transparent: true, opacity: 0.3 }));
      lines.userData = { kind: 'structure', building: b.uid, twin: true, tags: ['Structure'] };
      lines.name = `${b.uid}__lines`;
      group.add(lines);
    }

    // ③ 设备：按 (基元类型, 专题标签) 分组 → 每组一个 InstancedMesh，金属专题色实心体
    const devs = zone.devices || [];
    if (devs.length) addDeviceSolids(group, devs, b);

    // ④ 非设备实例：小装饰点(低存在感，scl 极值钳制防爆巨/爆隐)
    const insts = zone.instances || [];
    if (insts.length) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x5b6470, transparent: true, opacity: 0.35 });
      const im2 = new THREE.InstancedMesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), mat, insts.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      insts.forEach((ins, i) => {
        if (ins[3]) q.set(ins[3][0], ins[3][1], ins[3][2], ins[3][3]); else q.identity();
        const sc = ins[4] || [1, 1, 1];
        s.set(clampV(sc[0], 0.2, 3) * 0.4, clampV(sc[1], 0.2, 3) * 0.4, clampV(sc[2], 0.2, 3) * 0.4);
        m.compose(v3(ins[2]), q, s);
        im2.setMatrixAt(i, m);
      });
      im2.instanceMatrix.needsUpdate = true;
      im2.userData = { twin: true, decor: true, kind: 'decor' };
      im2.name = `${b.uid}__decor`;
      group.add(im2);
    }
  }

  // ---- 设备实心体：按块名选基元(立方/圆柱) + 专题金属色 + clamp(scl) 合理尺寸 ----
  function addDeviceSolids(group, devs, b) {
    const groups = new Map();
    devs.forEach((d) => {
      const at = core.asset_types[d.ati] || {};
      const prim = devicePrimitive(at.block);
      const tag = primaryTag(d.tags || at.tags || []);
      const key = `${prim.kind}|${tag || 'none'}`;
      let grp = groups.get(key);
      if (!grp) {
        const color = (tag && TAG_COLOR[tag]) || 0x8a929c;
        const mat = new THREE.MeshStandardMaterial({
          color, metalness: 0.68, roughness: 0.36, emissive: color, emissiveIntensity: 0.07,
        });
        const gm = prim.kind === 'cyl' ? new THREE.CylinderGeometry(0.5, 0.5, 1, 14) : new THREE.BoxGeometry(1, 1, 1);
        grp = { prim, mat, geo: gm, items: [], tag };
        groups.set(key, grp);
      }
      grp.items.push(d);
    });
    for (const [, grp] of groups) {
      const im = new THREE.InstancedMesh(grp.geo, grp.mat, grp.items.length);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const deviceMap = new Map();
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pos = new THREE.Vector3();
      grp.items.forEach((d, i) => {
        const sc = clampV((d.scl && d.scl[0] != null) ? d.scl[0] : 1, 0.5, 2.2);
        const sz = grp.prim.size;
        s.set(sz[0] * sc, sz[1] * sc, sz[2] * sc);
        if (d.rot) q.set(d.rot[0], d.rot[1], d.rot[2], d.rot[3]); else q.identity();
        pos.set(d.t[0], (d.t[1] || 0) + (sz[1] * sc) / 2, d.t[2]); // 基座落地
        m.compose(pos, q, s);
        im.setMatrixAt(i, m);
        const at = core.asset_types[d.ati] || {};
        const tags = d.tags || at.tags || [];
        deviceMap.set(i, { deviceId: d.uid, type: at.block || 'DEVICE', name: d.uid, tags, floor: d.floor });
        // UAIR 注册设备 + 直写全局 assetSlots
        registerUid(d.uid, {
          kind: 'device', batched: im, instanceId: i, object: im, building: b.uid,
          floor: d.floor, tags, glb: d.glb, path_uid: d.glb.replace(/\.glb$/, ''), name: d.uid, type: at.block,
        });
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true;
      im.userData = { deviceMap, twin: true, kind: 'devices', tags: grp.tag ? [grp.tag] : [] };
      im.name = `${b.uid}__dev_${grp.prim.kind}_${grp.tag || 'none'}`;
      group.add(im);
    }
  }

  // ---------- 楼层过滤 ----------
  function focusFloor(uid, floor) {
    const g = buildingGroups.get(uid);
    if (!g) return;
    // 结构(墙/柱/线)常显。设备目前全显(按楼 per-instance 过滤会破坏已按基元定尺寸的实例矩阵，留待后续)。
    g.traverse((o) => { if (o.userData && o.userData.kind === 'structure') o.visible = true; });
  }

  // ---------- 覆盖层：供应商/后端 glb 热替换 ----------
  /**
   * 解析顺序：后端 model_ref(/uploaded-models/...) → 确定性 /models/<uid>.glb
   * 命中即替换占位；uid/tags/transform 全继承 —— 供应商同 ID 覆盖文件即热更新。
   */
  async function loadOverride(uid, backendModelRef = null) {
    const d = resolveAsset(uid);
    if (!d || d.kind !== 'device') return false;
    const url = backendModelRef || d.glb;
    const loader = modelLoader || (await import('../three-utils/model-loader.js')).createModelLoader(renderer);
    try {
      const { scene: glbScene } = await loader.load(url, { normalize: false, addPlaceholderIfMissing: false });
      if (!glbScene) return false;
      glbScene.traverse((o) => {
        o.userData = { ...o.userData, assetCode: uid, twinOverride: true, tags: d.tags, deviceId: uid };
      });
      // 用设备原 transform 摆位
      glbScene.position.copy(deviceWorldPos(d));
      const g = buildingGroups.get(d.building);
      if (g) { g.add(glbScene); d.override = glbScene; }
      return true;
    } catch (_) {
      return false; // 优雅降级：保持占位
    }
  }

  function deviceWorldPos(d) {
    // 从 BatchedMesh 实例矩阵取世界位置
    if (d.batched && d.instanceId != null) {
      const m = new THREE.Matrix4();
      d.batched.getMatrixAt(d.instanceId, m);
      const p = new THREE.Vector3();
      m.decompose(p, new THREE.Quaternion(), new THREE.Vector3());
      return p;
    }
    return new THREE.Vector3();
  }

  // ---------- LOD：距离门控加载精模（骨架） ----------
  // 相机远离时保持占位/批处理实例，靠近阈值才异步加载 GLB，避免海量精模一次性拉爆带宽/显存。
  let lodCamera = null;
  let lodEnabled = true;
  let lodTick = 0;
  const LOD_LOAD_DIST = 60;             // 米：相机距离小于此值才加载精模
  const pendingOverrides = new Map();    // uid -> url（等待相机靠近再加载）

  function setCamera(cam) { lodCamera = cam; }
  function setLodEnabled(v) { lodEnabled = !!v; }

  function requestOverride(uid, url) {
    if (!lodEnabled || !lodCamera) return loadOverride(uid, url); // 关闭 LOD 或无相机：直接加载
    const d = resolveAsset(uid);
    if (!d) return Promise.resolve(false);
    const dist = lodCamera.position.distanceTo(deviceWorldPos(d));
    if (dist <= LOD_LOAD_DIST) return loadOverride(uid, url);
    pendingOverrides.set(uid, url); // 太远：挂起，updateLod 靠近后再加载
    return Promise.resolve(false);
  }

  function updateLod() {
    if (!lodEnabled || !lodCamera || !pendingOverrides.size) return;
    for (const [uid, url] of pendingOverrides) {
      const d = resolveAsset(uid);
      if (!d) { pendingOverrides.delete(uid); continue; }
      const dist = lodCamera.position.distanceTo(deviceWorldPos(d));
      if (dist <= LOD_LOAD_DIST) {
        pendingOverrides.delete(uid);
        loadOverride(uid, url);
      }
    }
  }

  // ---------- 数据层：传感器流 ----------
  /**
   * 物联网数据推入：写 userData.live_data；越阈值/ALARM 级 → 触发告警可视化。
   * 兼容 BatchedMesh 实例(自有脉冲)与 Group/建筑(alarmFlasher.flash)。
   */
  function updateSensorStreams(uid, data) {
    const d = resolveAsset(uid);
    if (!d) return false;
    // 写入实时数据
    if (d.object && d.object.isObject3D !== false) d.object.userData = d.object.userData || {};
    if (d.object) d.object.userData.live_data = data;
    if (d.batched) d.live_data = data;

    const level = String((data && (data.level || data.alarm_level)) || '').toUpperCase();
    const overThreshold = data && data.threshold != null && data.value != null && data.value > data.threshold;
    if (level === 'ALARM' || level === 'CRITICAL' || overThreshold) {
      if (d.batched && d.instanceId != null) {
        startPulse(uid, d.batched, d.instanceId);
      } else if (d.object && alarmFlasher && d.object.userData.assetCode) {
        alarmFlasher.flash(d.object.userData.assetCode); // 补全现有死代码断线
      }
    } else {
      stopPulse(uid);
    }
    return true;
  }

  // ---------- 告警脉冲(实例级，BatchedMesh setColorAt) ----------
  function startPulse(uid, batched, iid) {
    pulses.set(uid, { batched, iid, until: Infinity });
  }
  function stopPulse(uid) { pulses.delete(uid); }
  function clearAlarms() { pulses.clear(); }

  function update(tMs) {
    // LOD：节流检查（约每 500ms 一次，lodTick 与帧率绑定）
    if (lodTick++ % 30 === 0) updateLod();
    if (!pulses.size) return;
    const k = (Math.sin(tMs * 0.008) + 1) / 2;
    const c = new THREE.Color(ALARM_COLOR).multiplyScalar(0.4 + k * 0.6);
    for (const { batched, iid } of pulses.values()) {
      try { batched.setColorAt(iid, c); } catch (_) {}
    }
    for (const bm of new Set([...pulses.values()].map((p) => p.batched))) {
      try { if (bm.instanceColor) bm.instanceColor.needsUpdate = true; } catch (_) {}
    }
  }

  // ---------- 筛选层：横向专题图层 ----------
  /**
   * 切换专题：遍历自有场景树按 userData.tags 显隐/高亮，
   * 并桥接现有 topicLayers.setLayer(canonical) —— 两套命名双向对齐。
   */
  function toggleThematicLayer(tag, visible) {
    if (visible) activeLayers.add(tag); else activeLayers.delete(tag);
    const canonical = USER_TO_CANONICAL[tag];
    // 桥接到现有平台控制器
    try { if (topicLayers && canonical) topicLayers.setLayer(canonical, visible); } catch (_) {}
    // 自有树按 tags 应用
    if (root) root.traverse((o) => { if (o.userData && o.userData.twin) applyThematicToObject(o); });
    return [...activeLayers];
  }

  function applyThematicToObject(o) {
    if (!o.userData) return;
    const tags = o.userData.tags || [];
    const match = activeLayers.size === 0 || tags.some((t) => activeLayers.has(t));
    if (o.userData.kind === 'structure' || o.userData.kind === 'building-group') return; // 结构/容器不受专题隐藏
    if (o.isMesh && o.userData.kind === 'building') return;
    if (o.userData.deviceMap) {
      // BatchedMesh：按实例 tags 决定缩放(隐) — 简化为整体可见性随容器
      o.visible = match || activeLayers.size === 0;
      return;
    }
    o.visible = match || activeLayers.size === 0;
    // 高亮：匹配且无专题开启时正常；匹配时换 xray 高亮材质
    if (match && activeLayers.size > 0 && o.isMesh && o.material) {
      if (!o.userData._baseMat) o.userData._baseMat = o.material;
      o.material = highlightMat;
    } else if (o.userData._baseMat) {
      o.material = o.userData._baseMat;
    }
  }

  function applyThematicToGroup(group) {
    group.traverse((o) => { if (o.userData && o.userData.twin) applyThematicToObject(o); });
  }

  // ---------- 动态可调 ----------
  /** 运行时把静态设备绑定到后端 assetCode 槽位(持久化由调用方经 data-client 完成)。 */
  function bindAsset(uid, assetCode) {
    aliasAssetCode(assetCode, uid);
    const d = resolveAsset(uid);
    if (d) d.assetCode = assetCode;
    return true;
  }

  /** 运行时往任意对象注入模型 URL(覆盖占位)。 */
  async function injectModel(uid, url) { return requestOverride(uid, url); }

  /** 切换静态底图整体可见性(便于只看覆盖层)。 */
  function setBaseVisibility(on) { if (root) root.visible = on; }

  function dispose() {
    pulses.clear();
    if (root) {
      root.traverse((o) => {
        if (o.geometry) o.geometry.dispose?.();
        if (o.material) { if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.()); else o.material.dispose?.(); }
      });
      scene.remove(root);
    }
    root = null;
  }

  const api = {
    build, attach, focusBuilding, focusFloor, getBuildingBbox,
    resolveAsset, loadOverride, injectModel, bindAsset, setBaseVisibility,
    setCamera, setLodEnabled, requestOverride,
    updateSensorStreams, clearAlarms,
    toggleThematicLayer, update, dispose,
    USER_TO_CANONICAL, CANONICAL_TO_USER,
    get core() { return core; },
    get root() { return root; },
    get buildings() { return buildings; },
    get activeLayers() { return [...activeLayers]; },
  };
  return api;
}
