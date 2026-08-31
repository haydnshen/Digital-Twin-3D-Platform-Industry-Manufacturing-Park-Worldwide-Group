import { getSiteScene } from '../data/site-scenes.js';

/**
 * 底部驾驶舱 dock：电力 / 能源 / 热网 三块常驻面板。
 * 公开展示页无后端，数值为按园区真实体量校准的本地实时模拟：
 *   - 基线取站点配置 cockpitBaseline（按园区规模校准）
 *   - 叠加平滑随机游走（随机扰动惯性）+ 日负荷曲线（早晚双峰、夜间低谷）
 *   - 年累计值按"年进度 + 实时功率积分"真实增长
 * 每 3s 刷新一次。
 */
export function createCockpitDock({ dockEl, getSite }) {
  if (!dockEl) return null;

  const TICK_MS = 3000;
  const HISTORY = 48;
  let timer = null;
  let state = null; // { baseline, energyYear, kpis, history }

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

  function dayOfYear(d) {
    const start = new Date(d.getFullYear(), 0, 0);
    return Math.floor((d - start) / 86400000);
  }

  function initState() {
    const site = getSite?.() || {};
    const scene = getSiteScene(site);
    const baseline = scene.cockpitBaseline || {
      powerMW: 46, powerReactive: 0.962, transformerLoad: 68,
      steamTH: 118, steamPressure: 1.6, steamTemp: 260, waterT: 1850,
      gasNm3h: 9600, energyInstantMW: 58,
    };
    const energyYear = scene.energyYear || { electricMWh: 285000, gasKm3: 26000, heatGJ: 1450000, coldGJ: 520000, carbonTCO2e: 176000 };
    const now = new Date();
    state = {
      baseline,
      energyYear,
      siteName: site.name || scene.title || '--',
      kpis: {
        powerMW: baseline.powerMW * dailyCurve(now),
        powerFactor: baseline.powerReactive,
        transformerLoad: baseline.transformerLoad * dailyCurve(now),
        steamTH: baseline.steamTH * dailyCurve(now),
        steamPressure: baseline.steamPressure + (Math.random() - 0.5) * 0.06,
        steamTemp: baseline.steamTemp + (Math.random() - 0.5) * 6,
        gasNm3h: baseline.gasNm3h * dailyCurve(now),
        energyInstantMW: baseline.energyInstantMW * dailyCurve(now),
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
    k.powerMW = walk(k.powerMW, b.powerMW * curve, 0.008);
    k.transformerLoad = walk(k.transformerLoad, b.transformerLoad * curve, 0.006);
    k.steamTH = walk(k.steamTH, b.steamTH * curve, 0.008);
    k.steamPressure = walk(k.steamPressure, b.steamPressure, 0.004);
    k.steamTemp = walk(k.steamTemp, b.steamTemp, 0.003);
    k.gasNm3h = walk(k.gasNm3h, b.gasNm3h * curve, 0.01);
    k.energyInstantMW = walk(k.energyInstantMW, b.energyInstantMW * curve, 0.008);
    k.waterT = walk(k.waterT, b.waterT * curve, 0.008);
    k.powerFactor = Math.min(0.995, Math.max(0.9, b.powerReactive + (Math.random() - 0.5) * 0.008));

    state.history.power.push(k.powerMW);
    state.history.steam.push(k.steamTH);
    state.history.energy.push(k.energyInstantMW);
    Object.values(state.history).forEach((arr) => { if (arr.length > HISTORY) arr.shift(); });

    render();
  }

  // ── 渲染 ─────────────────────────────────────────────────────────────────
  const fmt = (n, digits = 1) => Number(n).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const fmtInt = (n) => Math.round(n).toLocaleString('zh-CN');

  function sparkSvg(values, color) {
    if (!values.length) return '';
    const min = Math.min(...values), max = Math.max(...values);
    const span = (max - min) || 1;
    const pts = values.map((v, i) => `${((i / Math.max(1, values.length - 1)) * 100).toFixed(2)},${(30 - ((v - min) / span) * 24 - 3).toFixed(2)}`).join(' ');
    return `<svg class="cockpit-spark" viewBox="0 0 100 30" preserveAspectRatio="none" style="color:${color}">
      <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
      <polyline points="${pts} 100,30 0,30" fill="currentColor" opacity=".10" stroke="none"/>
    </svg>`;
  }

  // 年累计电力：年进度占比 + 当日 0 点以来的实时功率积分（每 tick 真实增长）
  function yearElectricMWh() {
    const now = new Date();
    const yearFraction = dayOfYear(now) / 365;
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const hoursToday = (now - midnight) / 3600000;
    const avgMW = state.baseline.powerMW;
    return state.energyYear.electricMWh * yearFraction + avgMW * hoursToday + (state.kpis.powerMW * (TICK_MS / 3600000));
  }

  function panelPower() {
    const k = state.kpis;
    return `
      <div class="cockpit-panel electrical">
        <div class="cockpit-head"><b>电力系统</b><span>110kV 总降 · 实时模拟</span></div>
        <div class="cockpit-kpis">
          <div class="kpi big"><span>总有功负荷</span><b>${fmt(k.powerMW)}<i>MW</i></b></div>
          <div class="kpi"><span>功率因数</span><b>${k.powerFactor.toFixed(3)}</b></div>
          <div class="kpi"><span>变压器负载率</span><b>${fmt(k.transformerLoad, 0)}<i>%</i></b></div>
          <div class="kpi"><span>今日累计电量</span><b>${fmtInt(k.powerMW * ((new Date() - new Date(new Date().setHours(0, 0, 0, 0))) / 3600000))}<i>MWh</i></b></div>
        </div>
        ${sparkSvg(state.history.power, '#67e8f9')}
        <div class="cockpit-foot"><i class="ok"></i>带电运行正常 · 电能质量合格率 99.98%</div>
      </div>`;
  }

  function panelEnergy() {
    const k = state.kpis;
    const yearMWh = yearElectricMWh();
    const carbon = (yearMWh * 0.57) / 10000; // 万 tCO2e（按 site scenes 折算口径）
    return `
      <div class="cockpit-panel energy">
        <div class="cockpit-head"><b>综合能源</b><span>电 / 气 / 冷热 · 实时模拟</span></div>
        <div class="cockpit-kpis">
          <div class="kpi big"><span>综合能源功率</span><b>${fmt(k.energyInstantMW)}<i>MW</i></b></div>
          <div class="kpi"><span>天然气流量</span><b>${fmtInt(k.gasNm3h)}<i>Nm³/h</i></b></div>
          <div class="kpi"><span>年累计电力</span><b>${fmtInt(yearMWh)}<i>MWh</i></b></div>
          <div class="kpi"><span>折算碳排</span><b>${fmt(carbon)}<i>万tCO₂e</i></b></div>
        </div>
        ${sparkSvg(state.history.energy, '#4ade80')}
        <div class="cockpit-foot"><i class="ok"></i>综合能源利用效率 82.6% · 较基准年 +3.4pt</div>
      </div>`;
  }

  function panelThermal() {
    const k = state.kpis;
    return `
      <div class="cockpit-panel thermal">
        <div class="cockpit-head"><b>热网系统</b><span>蒸汽 / 凝结水 · 实时模拟</span></div>
        <div class="cockpit-kpis">
          <div class="kpi big"><span>蒸汽流量</span><b>${fmt(k.steamTH)}<i>t/h</i></b></div>
          <div class="kpi"><span>供汽压力</span><b>${fmt(k.steamPressure, 2)}<i>MPa</i></b></div>
          <div class="kpi"><span>供汽温度</span><b>${fmt(k.steamTemp, 0)}<i>°C</i></b></div>
          <div class="kpi"><span>补水流量</span><b>${fmtInt(k.waterT)}<i>t/h</i></b></div>
        </div>
        ${sparkSvg(state.history.steam, '#f59e0b')}
        <div class="cockpit-foot"><i class="ok"></i>供热正常 · 凝结水回收率 91.2%</div>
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
