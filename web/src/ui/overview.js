import { fetchSiteOverview } from '../data/data-client.js';
import { DEMO_SITE_DIRECTORY, getSiteScene, deriveYearlyEnergy } from '../data/site-scenes.js';

const SITE_STATUS = {
  'SITE-EAST-01': { state: 'normal', stateText: '正常', alarms: 2, utilization: 86, tag: '制造产业带 / 研发总部' },
  'SITE-DE-01': { state: 'normal', stateText: '正常', alarms: 1, utilization: 82, tag: '海外 / 化工制药产业' },
};

export function getSiteRuntime(site) {
  const key = site?.siteCode || site?.site_code;
  return SITE_STATUS[key] || { state: 'normal', stateText: '正常', alarms: 0, utilization: 75, tag: '基地' };
}

// 年度累计能源 = 今日日值 × 截至当日天数（年中口径，与底部驾驶舱数值逻辑自洽）
function renderSiteEnergyYear(site, scene) {
  const body = document.getElementById('site-energy-year');
  if (!body) return;
  const y = deriveYearlyEnergy(scene?.cockpitBaseline || {});
  const n = (v, d = 0) => Number(v).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
  body.innerHTML = `
    <div class="site-energy-row"><span>年累计电力</span><b>${n(y.electricMkWh)}</b><i>M kWh</i></div>
    <div class="site-energy-row"><span>年累计燃气</span><b>${n(y.gasWanM3)}</b><i>万Nm³</i></div>
    <div class="site-energy-row"><span>年累计热量</span><b>${n(y.heatWanGJ)}</b><i>万GJ</i></div>
    <div class="site-energy-row"><span>年累计冷量</span><b>${n(y.coldWanGJ)}</b><i>万GJ</i></div>
    <div class="site-energy-row total"><span>折算碳排</span><b>${n(y.carbonWanT, 1)}</b><i>万tCO₂e</i></div>
    <em>按今日数值 × ${y.days} 天（截至 8 月底）推算 · 实时模拟</em>`;
}

export function initOverview({ activeSite, onSelectSite } = {}) {
  const body = document.getElementById('overview-body');
  let current = activeSite || DEMO_SITE_DIRECTORY[0];
  const overviewCache = new Map();

  function render(nextActive = current) {
    current = nextActive || current;
    const currentCode = current.siteCode || current.site_code;
    const apiOverview = overviewCache.get(currentCode);
    const activeRt = apiOverview || getSiteRuntime(current);
    const activeScene = getSiteScene(current);
    renderSiteEnergyYear(current, activeScene);

    if (body) {
      body.innerHTML = `
        <label class="site-select-wrap">
          <span>当前基地</span>
          <select class="site-select" id="site-select">
            ${DEMO_SITE_DIRECTORY.map((site) => {
              const siteCode = site.siteCode || site.site_code;
              const selected = siteCode === currentCode ? 'selected' : '';
              return `<option value="${siteCode}" ${selected}>${site.name}</option>`;
            }).join('')}
          </select>
        </label>
        <div class="site-current ${activeRt.state}">
          <span class="site-state ${activeRt.state}"></span>
          <div class="site-main">
            <b>${current.name}</b>
            <small>${current.region} · ${activeRt.tag}</small>
          </div>
          <div class="site-metrics">
            <i>${activeRt.stateText}</i>
            <em>告警 ${activeRt.alarms}</em>
            <em>${(activeScene.deviceCount || 0).toLocaleString()} 点</em>
          </div>
        </div>`;

      const select = body.querySelector('#site-select');
      if (select) {
        select.onchange = () => {
          const site = DEMO_SITE_DIRECTORY.find((s) => (s.siteCode || s.site_code) === select.value);
          if (site) onSelectSite?.(site);
        };
      }
    }

    if (false) {
      const rows = [
        ['当前基地', current.name, activeRt.stateText],
        ['告警数量', String(activeRt.alarms), activeRt.state === 'warn' ? '预警' : '正常'],
        ['设备规模', `${activeScene.deviceCount} 台`, `${activeScene.buildings.length} 个单体`],
        ['运行负荷', `${activeRt.utilization}%`, activeRt.tag],
      ];

      alarmBody.innerHTML = rows.map(([name, value, meta]) => `
        <div class="al-row ${activeRt.state === 'warn' && name === '告警数量' ? 'crit' : ''}">
          <span class="al-dot"></span>
          <div class="al-main"><b>${name}</b><small>${value}</small></div>
          <span class="al-lv">${meta}</span>
        </div>`).join('');
    }
    refreshFromApi(currentCode);
  }

  async function refreshFromApi(siteCode) {
    if (!siteCode || overviewCache.has(siteCode)) return;
    try {
      const data = await fetchSiteOverview(siteCode);
      overviewCache.set(siteCode, data);
      const currentCode = current.siteCode || current.site_code;
      if (currentCode === siteCode) render(current);
    } catch {
      // 404/网络失败也缓存，避免每次 render 反复请求导致控制台刷屏
      overviewCache.set(siteCode, null);
    }
  }

  render(current);
  return { setActiveSite: render };
}
