// ==========================================================================
// 园区模拟数据「唯一真源」(纯 ESM、零依赖，浏览器 / 后端 / 仿真器共用同一份)
// --------------------------------------------------------------------------
// 口径铁律：
//   1. 园区 = Σ车间 + 公辅 + 其他单体；车间 = Σ产线；产线 = Σ20 台重点设备 + 其余设备汇总表。
//      任何一级的数值都由下一级求和得到，不允许单独造数。
//   2. 同一时刻(10 秒一拍)任何人、任何终端、任何页面算出的值完全相同(确定性函数，无 Math.random)。
//   3. 功率：园区/车间/产线用 MW，设备用 kW；电量 MWh / 万kWh；一律按园区当地时间计日。
//   4. 全部为模拟数据，界面必须标注「模拟数据」。
// 数据流：rawReadings() → 仿真器经 MQTT 发布 → 后端缓存 → /api/live/snapshot → buildSnapshot()
//         后端不可达时，前端用同一个 rawReadings() 推算，数值口径不变。
// ==========================================================================

export const TICK_MS = 10_000;
export const FACTOR = Object.freeze({
  gasKwhPerNm3: 9.89,      // 天然气折算 kWh/Nm³
  steamGJPerT: 2.8,        // 蒸汽焓 GJ/t
  gridTco2PerMWh: 0.57,    // 电力碳排因子 tCO₂/MWh
  gasTco2PerNm3: 0.00216,  // 天然气碳排因子 tCO₂/Nm³
});
export const METRICS = Object.freeze([
  { key: 'active_power', short: 'p', name: '有功功率', unit: 'kW', digits: 1 },
  { key: 'load_rate', short: 'load', name: '负载率', unit: '%', digits: 1 },
  { key: 'temperature', short: 'temp', name: '温度', unit: '°C', digits: 1 },
  { key: 'vibration', short: 'vib', name: '振动', unit: 'mm/s', digits: 2 },
  { key: 'current', short: 'cur', name: '电流', unit: 'A', digits: 1 },
]);
export const LIMITS = Object.freeze({
  temperature: { warn: 75, alarm: 85 },
  vibration: { warn: 7.1, alarm: 11 },
});
export const STATUS = Object.freeze({
  RUN: { key: 'RUN', text: '运行', rank: 3 },
  IDLE: { key: 'IDLE', text: '待机', rank: 2 },
  WARN: { key: 'WARN', text: '预警', rank: 1 },
  ALARM: { key: 'ALARM', text: '告警', rank: 0 },
});

// ── 园区静态台账 ───────────────────────────────────────────────────────────
// 工艺设备：[名称, 类型, 功率权重]；每种 2 台(1#/2#)，另加 5 种公共辅机 × 2 = 每线 20 台重点设备
const AUX = [['循环水泵', 'PUMP', 3], ['排风机', 'FAN', 2.5], ['液压站', 'HYDRAULIC', 4], ['除尘机组', 'FAN', 3], ['低压配电柜', 'PANEL', 1.5]];
const EAST = [
  ['B01', '冲压车间', 0.19, [
    ['开卷落料线', 0.30, [['开卷机', 'PRESS', 5], ['落料压力机', 'PRESS', 12], ['校平机', 'MACHINE', 5], ['垛料机器人', 'ROBOT', 2], ['废料输送机', 'CONVEYOR', 2]]],
    ['大型冲压线', 0.42, [['拉延压力机', 'PRESS', 16], ['修边压力机', 'PRESS', 11], ['整形压力机', 'PRESS', 10], ['上下料机器人', 'ROBOT', 2], ['端拾器输送机', 'CONVEYOR', 2]]],
    ['高速冲压线', 0.28, [['高速压力机', 'PRESS', 12], ['伺服送料机', 'MACHINE', 4], ['模具加热器', 'FURNACE', 6], ['检测工作站', 'STATION', 1], ['成品输送机', 'CONVEYOR', 2]]]]],
  ['B02', '焊装车间', 0.17, [
    ['底板焊接线', 0.34, [['点焊机器人', 'ROBOT', 7], ['弧焊机器人', 'ROBOT', 8], ['焊接变压器', 'PANEL', 9], ['夹具转台', 'MACHINE', 3], ['滚床输送机', 'CONVEYOR', 2]]],
    ['侧围焊接线', 0.31, [['点焊机器人', 'ROBOT', 7], ['涂胶机器人', 'ROBOT', 3], ['激光焊接机', 'MACHINE', 11], ['夹具转台', 'MACHINE', 3], ['滚床输送机', 'CONVEYOR', 2]]],
    ['总拼补焊线', 0.35, [['总拼机器人', 'ROBOT', 8], ['补焊机器人', 'ROBOT', 8], ['滚边机器人', 'ROBOT', 5], ['在线检测站', 'STATION', 2], ['提升机', 'CONVEYOR', 3]]]]],
  ['B03', '涂装车间', 0.20, [
    ['前处理电泳线', 0.33, [['脱脂槽加热器', 'FURNACE', 9], ['电泳整流机', 'PANEL', 12], ['超滤机组', 'PUMP', 5], ['纯水机组', 'PUMP', 5], ['悬挂输送机', 'CONVEYOR', 2]]],
    ['中涂面漆线', 0.31, [['喷涂机器人', 'ROBOT', 3], ['喷房空调机组', 'CHILLER', 13], ['静电发生器', 'PANEL', 3], ['供漆泵', 'PUMP', 3], ['地面输送机', 'CONVEYOR', 2]]],
    ['烘干固化线', 0.36, [['电泳烘干炉', 'FURNACE', 15], ['面漆烘干炉', 'FURNACE', 14], ['废气焚烧炉', 'FURNACE', 9], ['强冷机组', 'CHILLER', 7], ['炉体循环风机', 'FAN', 6]]]]],
  ['B04', '动力总成车间', 0.14, [
    ['壳体加工线', 0.36, [['加工中心', 'MACHINE', 9], ['深孔钻床', 'MACHINE', 6], ['珩磨机', 'MACHINE', 6], ['清洗机', 'PUMP', 5], ['桁架机械手', 'ROBOT', 2]]],
    ['轴类加工线', 0.35, [['数控车床', 'MACHINE', 7], ['数控磨床', 'MACHINE', 8], ['感应淬火机', 'FURNACE', 12], ['校直机', 'PRESS', 4], ['桁架机械手', 'ROBOT', 2]]],
    ['装配试验线', 0.29, [['拧紧机', 'MACHINE', 2], ['热试台架', 'STATION', 11], ['冷试台架', 'STATION', 8], ['气密检测机', 'STATION', 3], ['装配输送机', 'CONVEYOR', 2]]]]],
  ['B05', '总装车间', 0.10, [
    ['内饰装配线', 0.32, [['仪表台机械手', 'ROBOT', 3], ['风挡涂胶机器人', 'ROBOT', 3], ['板链输送机', 'CONVEYOR', 7], ['拧紧机', 'MACHINE', 2], ['升降工作台', 'MACHINE', 3]]],
    ['底盘合装线', 0.36, [['合装举升机', 'MACHINE', 6], ['自动拧紧站', 'STATION', 4], ['油液加注机', 'PUMP', 5], ['吊具输送机', 'CONVEYOR', 7], ['搬运小车充电站', 'PANEL', 6]]],
    ['终检下线线', 0.32, [['转鼓试验台', 'STATION', 11], ['淋雨试验间', 'PUMP', 8], ['四轮定位仪', 'STATION', 2], ['尾排风机', 'FAN', 5], ['检测输送机', 'CONVEYOR', 3]]]]],
];
const GERMANY = [
  ['B01', '合成反应车间', 0.22, [
    ['加氢反应线', 0.36, [['加氢反应釜', 'REACTOR', 13], ['氢气压缩机', 'COMPRESSOR', 14], ['进料计量泵', 'PUMP', 3], ['导热油炉', 'FURNACE', 10], ['在线分析仪', 'STATION', 1]]],
    ['缩合反应线', 0.32, [['缩合反应釜', 'REACTOR', 12], ['真空机组', 'COMPRESSOR', 8], ['滴加计量泵', 'PUMP', 3], ['冷冻盐水机', 'CHILLER', 10], ['在线分析仪', 'STATION', 1]]],
    ['发酵培养线', 0.32, [['发酵罐搅拌机', 'REACTOR', 12], ['无菌空压机', 'COMPRESSOR', 13], ['补料泵', 'PUMP', 3], ['灭菌加热器', 'FURNACE', 8], ['溶氧控制站', 'STATION', 1]]]]],
  ['B02', '精馏分离车间', 0.20, [
    ['常压精馏线', 0.33, [['塔釜再沸器', 'FURNACE', 13], ['回流泵', 'PUMP', 5], ['塔顶冷凝机组', 'CHILLER', 9], ['塔底采出泵', 'PUMP', 4], ['在线色谱仪', 'STATION', 1]]],
    ['减压精馏线', 0.36, [['减压再沸器', 'FURNACE', 12], ['蒸汽喷射真空机', 'COMPRESSOR', 11], ['回流泵', 'PUMP', 5], ['深冷机组', 'CHILLER', 10], ['在线色谱仪', 'STATION', 1]]],
    ['溶剂回收线', 0.31, [['回收塔加热器', 'FURNACE', 11], ['溶剂泵', 'PUMP', 5], ['活性炭吸附机组', 'FAN', 6], ['膜分离机组', 'PUMP', 8], ['储罐搅拌机', 'MACHINE', 4]]]]],
  ['B03', '结晶干燥车间', 0.17, [
    ['连续结晶线', 0.31, [['结晶釜搅拌机', 'REACTOR', 9], ['降温机组', 'CHILLER', 11], ['晶浆循环泵', 'PUMP', 6], ['粒度分析仪', 'STATION', 1], ['母液泵', 'PUMP', 4]]],
    ['离心过滤线', 0.29, [['卧式离心机', 'MACHINE', 12], ['刮刀离心机', 'MACHINE', 10], ['洗涤泵', 'PUMP', 4], ['氮气增压机', 'COMPRESSOR', 8], ['螺旋输送机', 'CONVEYOR', 3]]],
    ['喷雾干燥线', 0.40, [['喷雾干燥塔', 'FURNACE', 15], ['热风机', 'FAN', 10], ['雾化器', 'MACHINE', 7], ['旋风分离风机', 'FAN', 8], ['出料输送机', 'CONVEYOR', 2]]]]],
  ['B04', '制剂车间', 0.13, [
    ['固体制剂线', 0.35, [['湿法制粒机', 'MACHINE', 8], ['流化床干燥机', 'FURNACE', 11], ['高速压片机', 'PRESS', 7], ['薄膜包衣机', 'MACHINE', 7], ['金属检测仪', 'STATION', 1]]],
    ['无菌灌装线', 0.38, [['洗瓶机', 'PUMP', 6], ['隧道灭菌烘箱', 'FURNACE', 14], ['灌装机', 'MACHINE', 5], ['冻干机组', 'CHILLER', 15], ['轧盖机', 'MACHINE', 3]]],
    ['洁净空调线', 0.27, [['组合式空调机', 'CHILLER', 13], ['转轮除湿机', 'FAN', 9], ['高效送风机', 'FAN', 8], ['纯蒸汽发生器', 'FURNACE', 9], ['环境监测站', 'STATION', 1]]]]],
  ['B05', '包装物流车间', 0.08, [
    ['泡罩包装线', 0.36, [['泡罩包装机', 'MACHINE', 7], ['装盒机', 'MACHINE', 5], ['赋码检测站', 'STATION', 2], ['裹包机', 'FURNACE', 6], ['输送机', 'CONVEYOR', 3]]],
    ['码垛入库线', 0.30, [['码垛机器人', 'ROBOT', 5], ['缠绕机', 'MACHINE', 4], ['堆垛机', 'CONVEYOR', 8], ['穿梭车充电站', 'PANEL', 6], ['提升机', 'CONVEYOR', 4]]],
    ['冷链仓储线', 0.34, [['低温冷库机组', 'CHILLER', 13], ['冷风机', 'FAN', 7], ['阴凉库空调', 'CHILLER', 10], ['快速门', 'MACHINE', 1], ['温湿度监测站', 'STATION', 1]]]]],
];

const SITE_DEFS = [
  {
    code: 'SITE-EAST-01', slug: 'sz', prefix: '', name: '苏州某工业园区', short: '苏州园区', region: '华东', tag: '离散制造 · 冲焊涂总装',
    utcOffsetMin: () => 480, tzName: '北京时间', buildings: 1500, points: 300000,
    base: { powerMW: 600, pf: 0.962, transformers: 4, transformerMVA: 240, voltageKV: 220, freq: 50, steamTH: 118, steamMPa: 1.6, steamC: 260, gasNm3h: 9600, waterTH: 1850, coldMW: 24.3 },
    pu: 0.12, workshops: EAST,
  },
  {
    code: 'SITE-DE-01', slug: 'de', prefix: 'DE-', name: '德国海外园区', short: '德国园区', region: '欧洲', tag: '流程工业 · 化工制药',
    utcOffsetMin: berlinOffset, tzName: '当地时间', buildings: 1500, points: 300000,
    base: { powerMW: 730, pf: 0.958, transformers: 4, transformerMVA: 260, voltageKV: 220, freq: 50, steamTH: 315, steamMPa: 3.6, steamC: 420, gasNm3h: 26500, waterTH: 4200, coldMW: 39.4 },
    pu: 0.12, workshops: GERMANY,
  },
];
const KEY_SHARE = 0.25; // 重点设备约占产线负荷 25%，其余由「其余设备汇总表」计量

// 欧盟夏令时：3 月最后一个周日 01:00 UTC → 10 月最后一个周日 01:00 UTC
function berlinOffset(t) {
  const y = new Date(t).getUTCFullYear();
  const lastSunday = (m) => { const d = new Date(Date.UTC(y, m + 1, 0, 1)); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return d.getTime(); };
  return t >= lastSunday(2) && t < lastSunday(9) ? 120 : 60;
}

function buildSite(def) {
  const site = { ...def, otherShare: 1 - def.pu - def.workshops.reduce((n, w) => n + w[2], 0) };
  site.devices = [];
  site.lines = [];
  site.workshops = def.workshops.map(([wc, wname, wshare, lines], wi) => {
    const w = { code: def.prefix + wc, name: wname, share: wshare, index: wi, site: def.code };
    w.lines = lines.map(([lname, lshare, proc], li) => {
      const code = `${w.code}-F0${li + 1}`;
      const line = { code, name: lname, index: li, baseKW: def.base.powerMW * 1000 * wshare * lshare, workshop: w.code, workshopName: wname, site: def.code };
      const all = [...proc, ...AUX];
      const totalWeight = all.reduce((n, x) => n + x[2] * 2, 0);
      line.devices = all.flatMap(([name, type, weight], k) => [1, 2].map((unit) => {
        const no = k * 2 + unit;
        const ratedKW = Math.max(5, Math.round((line.baseKW * KEY_SHARE * weight) / totalWeight / 0.85 / 5) * 5);
        return { code: `${code}-D${String(no).padStart(2, '0')}`, no, name: `${unit}#${name}`, type, ratedKW, voltageKV: ratedKW > 200 ? 10 : 0.38, line: code, lineName: lname, workshop: w.code, workshopName: wname, site: def.code };
      }));
      site.devices.push(...line.devices);
      site.lines.push(line);
      return line;
    });
    return w;
  });
  site.meterCode = `${def.code}-MTR`;
  site.puCode = `${def.prefix}PU-MTR`;
  site.otherCode = `${def.prefix}OT-MTR`;
  return site;
}
export const SITES = SITE_DEFS.map(buildSite);
const SITE_BY_CODE = new Map(SITES.map((s) => [s.code, s]));
const DEVICE_BY_CODE = new Map(SITES.flatMap((s) => s.devices.map((d) => [d.code, d])));
const LINE_BY_CODE = new Map(SITES.flatMap((s) => s.lines.map((l) => [l.code, l])));
export const getSite = (code) => SITE_BY_CODE.get(code) || null;
export const getDevice = (code) => DEVICE_BY_CODE.get(code) || null;
export const getLine = (code) => LINE_BY_CODE.get(code) || null;
export const getWorkshop = (code) => SITES.flatMap((s) => s.workshops).find((w) => w.code === code) || null;

// ── 确定性工具 ─────────────────────────────────────────────────────────────
export const quantize = (t = Date.now()) => Math.floor(t / TICK_MS) * TICK_MS;
const hashCache = new Map();
export function hash01(str) {
  let v = hashCache.get(str);
  if (v === undefined) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
    v = (h >>> 0) / 4294967296;
    if (hashCache.size < 20000) hashCache.set(str, v);
  }
  return v;
}
// 平滑噪声 ∈ [-1,1]：四个不同周期的正弦叠加(约 1.5 / 7 / 31 / 140 分钟)
function noise(key, t) {
  const a = hash01(key) * 6.283;
  const s = t / 1000;
  return 0.3 * Math.sin(s / 14.3 + a) + 0.3 * Math.sin(s / 67 + a * 3.1) + 0.25 * Math.sin(s / 296 + a * 5.7) + 0.15 * Math.sin(s / 1337 + a * 9.2);
}
const localMs = (site, t) => t + site.utcOffsetMin(t) * 60_000;
export const localDayStart = (site, t) => Math.floor(localMs(site, t) / 86_400_000) * 86_400_000 - site.utcOffsetMin(t) * 60_000;
export const localHour = (site, t) => (localMs(site, t) % 86_400_000) / 3_600_000;
export function formatSiteTime(site, t, withSec = true) {
  return new Date(localMs(site, t)).toISOString().slice(11, withSec ? 19 : 16);
}
// 日负荷系数：10:30 / 14:30 双峰，凌晨低谷
export function dailyCurve(h) {
  return Math.min(1.18, 0.62 + 0.30 * Math.exp(-((h - 10.5) ** 2) / 7.5) + 0.26 * Math.exp(-((h - 14.5) ** 2) / 9));
}
const siteCurve = (site, t) => dailyCurve(localHour(site, t));

// ── 当日事件：每园区每天 2 台告警、5 台预警、8 台待机(由日期决定，全端一致) ─────────────
const eventCache = new Map();
export function dayEvents(site, t) {
  const day = localDayStart(site, t);
  const key = `${site.code}:${day}`;
  if (!eventCache.has(key)) {
    const map = new Map();
    const plan = [...Array(2).fill('ALARM'), ...Array(5).fill('WARN'), ...Array(8).fill('IDLE')];
    plan.forEach((status, i) => {
      let k = 0; let d;
      do { d = site.devices[Math.floor(hash01(`${key}:${i}:${k}`) * site.devices.length)]; k += 1; } while (map.has(d.code));
      map.set(d.code, { status, metric: hash01(`${key}:m${i}`) < 0.5 ? 'temperature' : 'vibration', since: quantize(day + hash01(`${key}:t${i}`) * 1_800_000) });
    });
    if (eventCache.size > 12) eventCache.clear();
    eventCache.set(key, map);
  }
  return eventCache.get(key);
}

const r = (v, n) => Number(v.toFixed(n));
// 单台设备读数：[有功kW, 负载率%, 温度°C, 振动mm/s, 电流A]
export function deviceReading(site, d, t) {
  const ev = dayEvents(site, t).get(d.code);
  const active = ev && t >= ev.since ? ev : null;
  const idle = active?.status === 'IDLE';
  const lf = idle ? 0.04 : Math.min(0.99, 0.85 * siteCurve(site, t) * (1 + 0.07 * noise(d.code, t)));
  const p = r(d.ratedKW * lf, 1);
  const hot = d.type === 'FURNACE' ? 52 : d.type === 'PANEL' ? 38 : 44;
  let temp = hot + hash01(`${d.code}T`) * 8 + lf * 8 + 1.2 * noise(`${d.code}t`, t);
  let vib = 1.2 + hash01(`${d.code}V`) * 2.2 + lf * 1.2 + 0.25 * noise(`${d.code}v`, t);
  if (idle) { temp = 26 + 2 * hash01(`${d.code}T`); vib = 0.1; }
  if (active && !idle) {
    const lim = LIMITS[active.metric][active.status === 'ALARM' ? 'alarm' : 'warn'];
    if (active.metric === 'temperature') temp = lim + 3 + 1.5 * noise(`${d.code}t`, t);
    else vib = lim + 0.9 + 0.5 * noise(`${d.code}v`, t);
  }
  return [p, r((p / d.ratedKW) * 100, 1), r(temp, 1), r(vib, 2), r(p / (1.732 * d.voltageKV * 0.9), 1)];
}
export function statusOf([, load, temp, vib]) {
  if (temp >= LIMITS.temperature.alarm || vib >= LIMITS.vibration.alarm) return 'ALARM';
  if (temp >= LIMITS.temperature.warn || vib >= LIMITS.vibration.warn) return 'WARN';
  return load < 8 ? 'IDLE' : 'RUN';
}

// ── 原始读数(仿真器发布的就是它)：{ code: number[] } ───────────────────────────
// 汇总电表：[kW]；园区总表：[功率因数, 电压kV, 频率Hz, 蒸汽t/h, 供汽MPa, 供汽°C, 燃气Nm³/h, 用水t/h, 供冷MW]
export const SITE_METER_KEYS = ['power_factor', 'voltage_kv', 'frequency_hz', 'steam_t_h', 'steam_mpa', 'steam_degc', 'gas_nm3_h', 'water_t_h', 'cold_mw'];
export function rawReadings(siteCode, time = Date.now()) {
  const site = getSite(siteCode);
  const t = quantize(time);
  const c = siteCurve(site, t);
  const b = site.base;
  const out = {};
  for (const d of site.devices) out[d.code] = deviceReading(site, d, t);
  for (const l of site.lines) out[`${l.code}-OTH`] = [r(l.baseKW * (1 - KEY_SHARE) * c * (1 + 0.02 * noise(l.code, t)), 1)];
  out[site.puCode] = [r(b.powerMW * 1000 * site.pu * c * (1 + 0.015 * noise(site.puCode, t)), 1)];
  out[site.otherCode] = [r(b.powerMW * 1000 * site.otherShare * c * (1 + 0.015 * noise(site.otherCode, t)), 1)];
  const n = (k, amp) => 1 + amp * noise(site.code + k, t);
  out[site.meterCode] = [
    r(b.pf + 0.004 * noise(`${site.code}pf`, t), 3), r(b.voltageKV * n('u', 0.006), 1), r(b.freq + 0.02 * noise(`${site.code}f`, t), 3),
    r(b.steamTH * c * n('st', 0.02), 1), r(b.steamMPa * n('sp', 0.01), 2), r(b.steamC * n('sc', 0.008), 0),
    r(b.gasNm3h * c * n('g', 0.02), 0), r(b.waterTH * c * n('w', 0.02), 0), r(b.coldMW * c * n('c', 0.02), 1),
  ];
  return out;
}

// ── 累计量：对日负荷曲线积分(5 分钟步长)，保证「今日」「本年」与瞬时值同源 ─────────────
const STEP_H = 1 / 12;
const CUM = (() => { const a = [0]; for (let i = 0; i < 288; i += 1) a.push(a[i] + dailyCurve((i + 0.5) * STEP_H) * STEP_H); return a; })();
export const FULL_DAY_EQ_HOURS = CUM[288]; // 全天等效满负荷小时
function eqHoursToday(site, t) { const x = localHour(site, t) / STEP_H; const i = Math.min(287, Math.floor(x)); return CUM[i] + (CUM[i + 1] - CUM[i]) * (x - i); }
export function fullDaysThisYear(site, t) {
  const l = new Date(localMs(site, t));
  return Math.floor((l.getTime() - Date.UTC(l.getUTCFullYear(), 0, 1)) / 86_400_000);
}
export function energyTotals(site, t) {
  const b = site.base;
  const make = (h) => {
    const elecMWh = b.powerMW * h; const gasNm3 = b.gasNm3h * h; const steamT = b.steamTH * h;
    return { elecMWh, gasNm3, steamT, heatGJ: steamT * FACTOR.steamGJPerT, coldGJ: b.coldMW * 3.6 * h, waterT: b.waterTH * h, carbonT: elecMWh * FACTOR.gridTco2PerMWh + gasNm3 * FACTOR.gasTco2PerNm3 };
  };
  const h = eqHoursToday(site, t);
  return { today: make(h), year: make(fullDaysThisYear(site, t) * FULL_DAY_EQ_HOURS + h), yesterday: make(FULL_DAY_EQ_HOURS), days: fullDaysThisYear(site, t) + 1 };
}

// 按权重把总量拆给各分项，且分项之和严格等于总量
function splitTotal(total, weights, digits) {
  const sum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w) => r((total * w) / sum, digits));
  parts[0] = r(parts[0] + (total - parts.reduce((a, b) => a + b, 0)), digits);
  return parts;
}

// ── 快照：把原始读数逐级汇总成页面可直接使用的结构 ──────────────────────────────
export function buildSnapshot(siteCode, raw, time) {
  const site = getSite(siteCode);
  const t = quantize(time);
  const events = dayEvents(site, t);
  const devices = {};
  const lines = {};
  const workshops = {};
  const alarms = [];
  const blank = () => ({ RUN: 0, IDLE: 0, WARN: 0, ALARM: 0 });
  const total = blank();
  let siteKW = 0;
  for (const w of site.workshops) {
    const W = { code: w.code, name: w.name, kw: 0, counts: blank(), lines: [] };
    for (const l of w.lines) {
      const L = { code: l.code, name: l.name, workshop: w.code, workshopName: w.name, kw: 0, keyKW: 0, otherKW: 0, counts: blank() };
      for (const d of l.devices) {
        const v = raw[d.code] || deviceReading(site, d, t);
        const status = statusOf(v);
        const D = { ...d, p: v[0], load: v[1], temp: v[2], vib: v[3], cur: v[4], status };
        devices[d.code] = D;
        L.keyKW += D.p; L.counts[status] += 1; W.counts[status] += 1; total[status] += 1;
        if (status === 'ALARM' || status === 'WARN') {
          const metric = (status === 'ALARM' ? D.temp >= LIMITS.temperature.alarm : D.temp >= LIMITS.temperature.warn) ? 'temperature' : 'vibration';
          const m = METRICS.find((x) => x.key === metric);
          const value = metric === 'temperature' ? D.temp : D.vib;
          const limit = LIMITS[metric][status === 'ALARM' ? 'alarm' : 'warn'];
          alarms.push({ code: d.code, device: D, status, metric, metricName: m.name, unit: m.unit, value, limit, since: events.get(d.code)?.since ?? t, text: `${m.name} ${value}${m.unit}，超过${STATUS[status].text}限值 ${limit}${m.unit}` });
        }
      }
      L.keyKW = r(L.keyKW, 1);
      L.otherKW = (raw[`${l.code}-OTH`] || [0])[0];
      L.kw = r(L.keyKW + L.otherKW, 1);
      // OEE = 可用率 × 性能率 × 良率，可用率随停机/告警设备数下降
      const availability = 1 - (L.counts.IDLE * 0.5 + L.counts.ALARM) / 20 * 0.6 - 0.03;
      const performance = 0.93 + 0.02 * noise(`${l.code}pf`, t);
      const quality = 0.985 + 0.006 * noise(`${l.code}q`, t);
      L.availability = r(availability * 100, 1); L.performance = r(performance * 100, 1); L.quality = r(quality * 100, 1);
      L.oee = r(availability * performance * quality * 100, 1);
      L.status = L.counts.ALARM ? 'ALARM' : L.counts.WARN ? 'WARN' : 'RUN';
      lines[l.code] = L; W.lines.push(L); W.kw += L.kw;
    }
    W.kw = r(W.kw, 1);
    W.oee = r(W.lines.reduce((n, l) => n + l.oee, 0) / W.lines.length, 1);
    W.status = W.counts.ALARM ? 'ALARM' : W.counts.WARN ? 'WARN' : 'RUN';
    workshops[w.code] = W; siteKW += W.kw;
  }
  const puKW = (raw[site.puCode] || [0])[0];
  const otherKW = (raw[site.otherCode] || [0])[0];
  siteKW = r(siteKW + puKW + otherKW, 1);
  const m = raw[site.meterCode];
  const [pf, voltageKV, freq, steamTH, steamMPa, steamC, gasNm3h, waterTH, coldMW] = m;
  const powerMW = siteKW / 1000;
  const mva = powerMW / pf;
  const T = splitTotal(powerMW, Array.from({ length: site.base.transformers }, (_, i) => 1 + 0.06 * (hash01(`${site.code}T${i}`) - 0.5) + 0.01 * noise(`${site.code}T${i}`, t)), 3);
  const transformers = T.map((mw, i) => { const s = mw / pf; const load = (s / site.base.transformerMVA) * 100; return { name: `${i + 1}#主变`, mw, mva: r(s, 1), ratedMVA: site.base.transformerMVA, load: r(load, 1), oilTemp: r(38 + load * 0.28 + noise(`${site.code}o${i}`, t), 1) }; });
  const wsNames = site.workshops.map((w) => w.name);
  const heatW = site.workshops.map((w) => (/涂装|精馏|合成|干燥/.test(w.name) ? 2.4 : 0.8) * w.share);
  const steamUse = splitTotal(steamTH, [...heatW, 0.10, 0.04], 1).map((v, i) => ({ name: [...wsNames, '采暖与生活', '管网损失'][i], value: v }));
  const gasUse = splitTotal(gasNm3h, [0.86, 0.10, 0.04], 0).map((v, i) => ({ name: ['蒸汽锅炉', '工艺直燃', '食堂与其他'][i], value: v }));
  const waterUse = splitTotal(waterTH, [0.46, 0.34, 0.12, 0.08], 0).map((v, i) => ({ name: ['冷却塔补水', '工艺用水', '锅炉补水', '生活用水'][i], value: v }));
  const chillers = splitTotal(coldMW, [1.02, 1, 0.98], 1).map((mw, i) => { const cop = r(5.1 + 0.15 * noise(`${site.code}ch${i}`, t), 2); return { name: `${i + 1}#冷水机组`, coldMW: mw, cop, powerMW: r(mw / cop, 2), supplyC: r(7 + 0.2 * noise(`${site.code}cs${i}`, t), 1), returnC: r(12 + 0.3 * noise(`${site.code}cr${i}`, t), 1) }; });
  const heatStations = splitTotal(steamTH * 0.4, [1.1, 1, 0.9], 1).map((th, i) => ({ name: `${i + 1}#换热站`, steamTH: th, heatMW: r((th * FACTOR.steamGJPerT) / 3.6, 1), supplyC: r(82 + noise(`${site.code}hs${i}`, t), 1), returnC: r(56 + noise(`${site.code}hr${i}`, t), 1), dpMPa: r(0.28 + 0.01 * noise(`${site.code}hd${i}`, t), 3) }));
  const totals = energyTotals(site, t);
  const gasMW = (gasNm3h * FACTOR.gasKwhPerNm3) / 1000;
  alarms.sort((a, b) => STATUS[a.status].rank - STATUS[b.status].rank || a.since - b.since);
  return {
    site, siteCode, t, devices, lines, workshops, alarms, counts: total,
    power: { mw: r(powerMW, 2), pf, voltageKV, freq, mva: r(mva, 1), transformerLoad: r((mva / (site.base.transformerMVA * site.base.transformers)) * 100, 1), transformers, thdU: r(1.6 + 0.2 * noise(`${site.code}thd`, t), 2), unbalance: r(0.7 + 0.1 * noise(`${site.code}ub`, t), 2), puMW: r(puKW / 1000, 2), otherMW: r(otherKW / 1000, 2) },
    energy: { totalMW: r(powerMW + gasMW, 1), gasMW: r(gasMW, 1), gasNm3h, waterTH, coldMW, gasUse, waterUse, chillers, carbonTH: r(powerMW * FACTOR.gridTco2PerMWh + gasNm3h * FACTOR.gasTco2PerNm3, 1) },
    heat: { steamTH, steamMPa, steamC, heatMW: r((steamTH * FACTOR.steamGJPerT) / 3.6, 1), steamUse, heatStations },
    totals,
    status: total.ALARM ? 'ALARM' : total.WARN ? 'WARN' : 'RUN',
  };
}
export const localSnapshot = (siteCode, time = Date.now()) => buildSnapshot(siteCode, rawReadings(siteCode, time), time);

// ── 趋势序列(与实时值同一函数，末点即当前值) ─────────────────────────────────
// getter: (site, t) => number
export function series(site, end, spanMs, points, getter) {
  const e = quantize(end);
  return Array.from({ length: points }, (_, i) => { const t = quantize(e - spanMs + (spanMs * (i + 1)) / points); return { t, v: getter(site, t) }; });
}
export const deviceMetricAt = (d, idx) => (site, t) => deviceReading(site, d, t)[idx];
export function lineKWAt(l) { return (site, t) => r(l.devices.reduce((n, d) => n + deviceReading(site, d, t)[0], 0) + l.baseKW * (1 - KEY_SHARE) * siteCurve(site, t) * (1 + 0.02 * noise(l.code, t)), 1); }
export function workshopMWAt(w) { const fs = w.lines.map(lineKWAt); return (site, t) => r(fs.reduce((n, f) => n + f(site, t), 0) / 1000, 3); }
export const siteMWAt = (site, t) => r((site.workshops.reduce((n, w) => n + workshopMWAt(w)(site, t), 0) * 1000 + site.base.powerMW * 1000 * siteCurve(site, t) * (site.pu * (1 + 0.015 * noise(site.puCode, t)) + site.otherShare * (1 + 0.015 * noise(site.otherCode, t)))) / 1000, 2);
export const meterAt = (idx) => (site, t) => {
  const b = site.base; const c = siteCurve(site, t); const n = (k, a) => 1 + a * noise(site.code + k, t);
  return [() => r(b.pf + 0.004 * noise(`${site.code}pf`, t), 3), () => r(b.voltageKV * n('u', 0.006), 1), () => r(b.freq + 0.02 * noise(`${site.code}f`, t), 3), () => r(b.steamTH * c * n('st', 0.02), 1), () => r(b.steamMPa * n('sp', 0.01), 2), () => r(b.steamC * n('sc', 0.008), 0), () => r(b.gasNm3h * c * n('g', 0.02), 0), () => r(b.waterTH * c * n('w', 0.02), 0), () => r(b.coldMW * c * n('c', 0.02), 1)][idx]();
};
