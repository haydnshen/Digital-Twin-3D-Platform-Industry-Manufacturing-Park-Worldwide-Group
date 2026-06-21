import { fetchAlarms } from '../data/data-client.js';

function levelClass(level = '') {
  return /critical|alarm/i.test(level) ? 'crit' : '';
}

function rowHtml(alarm) {
  const title = alarm.title || alarm.metric_name || alarm.asset_code || '告警事件';
  const value = alarm.value_text || alarm.threshold_text || alarm.metric_name || '';
  const level = alarm.level || alarm.status || 'OPEN';
  return `
    <div class="al-row ${levelClass(level)}">
      <span class="al-dot"></span>
      <div class="al-main"><b>${title}</b><small>${alarm.asset_code || '--'} ${value}</small></div>
      <span class="al-lv">${level}</span>
    </div>`;
}

export function createAlarmPanel({ body, refreshButton, getSite } = {}) {
  let currentSiteCode = '';

  async function refresh() {
    const site = getSite?.();
    currentSiteCode = site?.siteCode || site?.site_code || currentSiteCode || '';
    if (!body) return;
    body.innerHTML = '<div class="al-row"><div class="al-main"><b>加载告警...</b><small>读取 /api/alarms</small></div></div>';
    try {
      const data = await fetchAlarms({ siteCode: currentSiteCode, status: 'OPEN', limit: 10 });
      const items = Array.isArray(data.items) ? data.items : [];
      body.innerHTML = items.length
        ? items.map(rowHtml).join('')
        : '<div class="al-row"><div class="al-main"><b>暂无未关闭告警</b><small>当前基地正常</small></div><span class="al-lv">OK</span></div>';
    } catch (err) {
      body.innerHTML = `<div class="al-row crit"><span class="al-dot"></span><div class="al-main"><b>告警读取失败</b><small>${err.message}</small></div></div>`;
    }
  }

  refreshButton?.addEventListener('click', refresh);
  refresh();
  return { refresh };
}
