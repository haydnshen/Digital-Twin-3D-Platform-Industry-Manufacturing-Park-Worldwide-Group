import { getSiteScene, daysElapsedThisYear } from '../data/site-scenes.js';

/**
 * 底部驾驶舱 dock：电力 / 能源 / 热网 三块常驻面板。
 * 公开展示页无后端，数值为按园区真实体量校准的本地实时模拟：
 *   - 口径：220kV 总降压，功率 M kW（兆千瓦）、电量 M kWh（兆千瓦时），园区级大体量
 *   - 基线取站点配置 cockpitBaseline（按园区规模校准）
 *   - 叠加平滑随机游走 + 日负荷双峰曲线（10:30/14:30 双峰、03:30 夜谷 62%）
 *   - 年累计值 = 日值 × 截至当日天数（年中口径，与今日数值逻辑自洽）
 * 每 3s 刷新一次。
 */
export function createCockpitDock({ dockEl, getSite }) {
  if (!dockEl) return null;

  const TICK_MS = 3000;
  const HISTORY = 48;
  const STEAM_GJ_PER_T = 2.8; // 蒸汽焓（中低压混合口径 GJ/t）
  let timer = null;
  let state = null; // { baseline, days, kpis, history }

  // ── 模拟内核 ──────────────────────────────────────────────────────────────
  // 日负荷系数：双峰曲线（10:30 / 14:30 双峰，03:30 低谷，夜间保有 62%）
  function dailyCurve(date) {
    const h = date.getHours() + date.getMinutes() / 60;
    const peak1 = Math.exp(-(((h - 10.5) ** 2) / 7.5));
    const peak2 = Math.exp(-(((h - 14.5) ** 2) / 9));
    const base = 0.62 + 0.30 * peak1 + 0.26 * peak2;
    return Math.min(1.18, base);
  }

  // 平滑随机游走：新值 = 旧值 + 向基线回归的弹性 + 随机扰动
  function walk(prev, base, jitter = 0.012) {
    const pull = (base - prev) * 0.18;
    const noise = (Math.random() - 0.5) * 2 * base * jitter;
    return Math.max(base * 0.55, prev + pull + noise);
  }

  function initState() {
    const site = getSite?.() || {};
    const scene = getSiteScene(site);
    const baseline = scene.cockpitBaseline || {
      powerMkW: 0.6, powerReactive: 0.962, transformerLoad: 68, gridVoltage: '220kV 总降',
      steamTH: 118, steamPressure: 1.6, steamTemp: 260, waterT: 1850,
      gasNm3h: 9600, energyInstantMkW: 0.75, dailyColdGJ: 2100,
    };
    const now = new Date();
    state = {
      baseline,
      days: daysElapsedThisYear(now), // 截至当日的年内天数（8 月底 = 243）
      kpis: {
        powerMkW: baseline.powerMkW * dailyCurve(now),
        powerFactor: baseline.powerReactive,
        transformerLoad: baseline.transformerLoad * dailyCurve(now),
        steamTH: baseline.steamTH * dailyCurve(now),
        steamPressure: baseline.steamPressure + (Math.random() - 0.5) * 0.06,
        steamTemp: baseline.steamTemp + (Math.random() - 0.5) * 6,
        gasNm3h: baseline.gasNm3h * dailyCurve(now),
        energyInstantMkW: baseline.energyInstantMkW * dailyCurve(now),
        waterT: baseline.waterT * dailyCurve(now),
      },
      history: { power: [], steam: [], energy: [] },
    };
  }

  function tick() {
    if (!state) initState();
    const b = state.baseline;
    const k = state.kpis;
    const curve = dailyCurve(new Date());
    k.powerMkW = walk(k.powerMkW, b.powerMkW * curve, 0.008);
    k.transformerLoad = walk(k.transformerLoad, b.transformerLoad * curve, 0.006);
    k.steamTH = walk(k.steamTH, b.steamTH * curve, 0.008);
    k.steamPressure = walk(k.steamPressure, b.steamPressure, 0.004);
    k.steamTemp = walk(k.steamTemp, b.steamTemp, 0.003);
    k.gasNm3h = walk(k.gasNm3h, b.gasNm3h * curve, 0.01);
    k.energyInstantMkW = walk(k.energyInstantMkW, b.energyInstantMkW * curve, 0.008);
    k.waterT = walk(k.waterT, b.waterT * curve, 0.008);
    k.powerFactor = Math.min(0.995, Math.max(0.9, b.powerReactive + (Math.random() - 0.5) * 0.008));

    state.history.power.push(k.powerMkW);
    state.history.steam.push(k.steamTH);
    state.history.energy.push(k.energyInstantMkW);
    Object.values(state.history).forEach((arr) => { if (arr.length > HISTORY) arr.shift(); });

    render();
  }

  // ── 渲染 ─────────────────────────────────────────────────────────────────
  const fmt = (n, digits = 2) => Number(n).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const fmtInt = (n) => Math.round(n).toLocaleString('zh-CN');

  function sparkSvg(values, color, uid) {
    if (values.length < 2) return '';
    const min = Math.min(...values), max = Math.max(...values);
    const span = (max - min) || 1;
    const px = (i) => (i / (values.length - 1)) * 100;
    const py = (v) => (29 - ((v - min) / span) * 22 - 4).toFixed(2);
    const pts = values.map((v, i) => `${px(i).toFixed(2)},${py(v)}`).join(' ');
    const last = values[values.length - 1];
    return `<svg class="cockpit-spark" viewBox="0 0 100 32" preserveAspectRatio="none" style="color:${color}" aria-hidden="true">
      <defs><linearGradient id="spark-${uid}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="currentColor" stop-opacity=".22"/>
        <stop offset="1" stop-color="currentColor" stop-opacity="0"/>
      </linearGradient></defs>
      <polyline points="${pts} 100,32 0,32" fill="url(#spark-${uid})" stroke="none"/>
      <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      <circle cx="${px(values.length - 1).toFixed(2)}" cy="${py(last)}" r="2" fill="currentColor" vector-effect="non-scaling-stroke"/>
    </svg>`;
  }

  // 年累计电力（M kWh）= 日均负荷(M kW) × 24h × 年内天数 —— 与侧栏"基地年度累计能源"同口径
  function yearElectricMkWh() {
    const avgPowerMkW = state.baseline.powerMkW;
    return avgPowerMkW * 24 * state.days;
  }

  function panelPower() {
    const k = state.kpis;
    const hoursToday = (new Date() - new Date(new Date().setHours(0, 0, 0, 0))) / 3600000;
    return `
      <div class="cockpit-panel electrical">
        <div class="cockpit-head"><b>电力系统</b><span>${state.baseline.gridVoltage || '220kV 总降'}</span></div>
        <div class="cockpit-body">
          <div class="cockpit-hero"><span>总有功负荷</span><b>${fmt(k.powerMkW)}<i>M kW</i></b></div>
          <div class="cockpit-side">
            <div class="kpi"><span>功率因数</span><b>${k.powerFactor.toFixed(3)}</b></div>
            <div class="kpi"><span>变压器负载率</span><b>${fmt(k.transformerLoad, 0)}<i>%</i></b></div>
            <div class="kpi"><span>今日累计电量</span><b>${fmt(k.powerMkW * hoursToday)}<i>M kWh</i></b></div>
          </div>
        </div>
        ${sparkSvg(state.history.power, '#67e8f9', 'pw')}
        <div class="cockpit-foot"><i class="ok"></i><span>带电运行正常 · 电能质量合格率 99.98%</span><em>实时模拟</em></div>
      </div>`;
  }

  function panelEnergy() {
    const k = state.kpis;
    const yearMkWh = yearElectricMkWh();
    const carbonWanT = yearMkWh * 0.057; // 万tCO₂e（0.57 t/MWh 折算）
    return `
      <div class="cockpit-panel energy">
        <div class="cockpit-head"><b>综合能源</b><span>电 / 气 / 冷热</span></div>
        <div class="cockpit-body">
          <div class="cockpit-hero"><span>综合能源功率</span><b>${fmt(k.energyInstantMkW)}<i>M kW</i></b></div>
          <div class="cockpit-side">
            <div class="kpi"><span>天然气流量</span><b>${fmtInt(k.gasNm3h)}<i>Nm³/h</i></b></div>
            <div class="kpi"><span>年累计电力</span><b>${fmtInt(yearMkWh)}<i>M kWh</i></b></div>
            <div class="kpi"><span>折算碳排</span><b>${fmt(carbonWanT)}<i>万tCO₂e</i></b></div>
          </div>
        </div>
        ${sparkSvg(state.history.energy, '#4ade80', 'en')}
        <div class="cockpit-foot"><i class="ok"></i><span>综合能源利用效率 82.6% · 较基准年 +3.4pt</span><em>实时模拟</em></div>
      </div>`;
  }

  function panelThermal() {
    const k = state.kpis;
    const yearHeatWanGJ = (state.baseline.steamTH * 24 * STEAM_GJ_PER_T * state.days) / 10000;
    return `
      <div class="cockpit-panel thermal">
        <div class="cockpit-head"><b>热网系统</b><span>蒸汽 / 凝结水</span></div>
        <div class="cockpit-body">
          <div class="cockpit-hero"><span>蒸汽流量</span><b>${fmt(k.steamTH, 1)}<i>t/h</i></b></div>
          <div class="cockpit-side">
            <div class="kpi"><span>供汽压力</span><b>${fmt(k.steamPressure)}<i>MPa</i></b></div>
            <div class="kpi"><span>供汽温度</span><b>${fmt(k.steamTemp, 0)}<i>°C</i></b></div>
            <div class="kpi"><span>年累计热量</span><b>${fmtInt(yearHeatWanGJ)}<i>万GJ</i></b></div>
          </div>
        </div>
        ${sparkSvg(state.history.steam, '#f59e0b', 'th')}
        <div class="cockpit-foot"><i class="ok"></i><span>供热正常 · 凝结水回收率 91.2%</span><em>实时模拟</em></div>
      </div>`;
  }

  function render() {
    if (!state) return;
    dockEl.hidden = false;
    dockEl.innerHTML = `
      <div class="cockpit-board">
        ${panelPower()}
        ${panelEnergy()}
        ${panelThermal()}
      </div>`;
  }

  function start() {
    stop();
    initState();
    tick();
    timer = setInterval(tick, TICK_MS);
  }
  function stop() {
    clearInterval(timer);
    timer = null;
  }

  start();
  return {
    rebuild: start,
    stop,
  };
}
