import { fetchSiteOverview } from '../data/data-client.js';
import { DEMO_SITE_DIRECTORY, getSiteScene } from '../data/site-scenes.js';

const SITE_STATUS = {
  'SITE-EAST-01': { state: 'normal', stateText: '正常', alarms: 2, utilization: 86, tag: '总部 / 研发' },
  'SITE-SOUTH-02': { state: 'warn', stateText: '预警', alarms: 8, utilization: 91, tag: '零部件 / 密集厂房' },
  'SITE-WEST-03': { state: 'normal', stateText: '正常', alarms: 1, utilization: 78, tag: '组装 / 大单体' },
  'SITE-THAI-04': { state: 'normal', stateText: '正常', alarms: 0, utilization: 73, tag: '海外 / 高层小园区' },
  'SITE-DE-05': { state: 'offline', stateText: '离线', alarms: '--', utilization: 0, tag: '海外 / 扁平园区' },
};

export function getSiteRuntime(site) {
  const key = site?.siteCode || site?.site_code;
  return SITE_STATUS[key] || { state: 'normal', stateText: '正常', alarms: 0, utilization: 75, tag: '基地' };
}

function renderSiteEnergyYear(site, scene, apiYearly = null) {
  const body = document.getElementById('site-energy-year');
  if (!body) return;
  const code = site?.siteCode || site?.site_code || 'SITE';
  const seed = code.split('').reduce((n, c) => n + c.charCodeAt(0), 0);
  const buildingFactor = Math.max(1, scene?.buildings?.length || 1);
  const deviceFactor = Math.max(1, scene?.deviceCount || 500);
  const fallback = {
    electricMWh: Math.round((deviceFactor * 11.8 + buildingFactor * 420 + seed) / 10),
    gasKm3: Math.round((deviceFactor * 1.6 + buildingFactor * 90 + seed) / 10),
    heatGJ: Math.round((deviceFactor * 2.2 + buildingFactor * 130 + seed) / 10),
    coldGJ: Math.round((deviceFactor * 2.8 + buildingFactor * 160 + seed) / 10),
  };
  const data = apiYearly || fallback;
  const electric = Number(data.electricMWh || 0);
  const gas = Number(data.gasKm3 || 0);
  const heat = Number(data.heatGJ || 0);
  const cold = Number(data.coldGJ || 0);
  const carbon = data.carbonTCO2e ?? Math.round((electric * 0.57 + gas * 0.21) / 10);
  const updated = data.updatedAt ? new Date(data.updatedAt).toLocaleDateString('zh-CN') : new Date().toLocaleDateString('zh-CN');
  body.innerHTML = `
    <div class="site-energy-row"><span>年累计电力</span><b>${electric.toLocaleString()}</b><i>MWh</i></div>
    <div class="site-energy-row"><span>年累计燃气</span><b>${gas.toLocaleString()}</b><i>km3</i></div>
    <div class="site-energy-row"><span>年累计热量</span><b>${heat.toLocaleString()}</b><i>GJ</i></div>
    <div class="site-energy-row"><span>年累计冷量</span><b>${cold.toLocaleString()}</b><i>GJ</i></div>
    <div class="site-energy-row total"><span>折算碳排</span><b>${carbon.toLocaleString()}</b><i>tCO2e</i></div>
    <em>按基地日级数据刷新 · ${updated}</em>`;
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
    renderSiteEnergyYear(current, activeScene, apiOverview?.yearlyEnergy);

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
            <em>${activeScene.buildings.length} 栋</em>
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
