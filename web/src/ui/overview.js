// 大屏全局总览 + 实时告警 (图扑式数字孪生大屏框架)。
// 设备状态环形图 + 在线/故障/离线计数 + 告警列表。本阶段用代表性数据，
// 接后端需登录(JWT)后改 /api/assets/summary 与 /api/alarms。

function donut(segments, size = 96) {
  const r = size / 2 - 9, cx = size / 2, cy = size / 2, C = 2 * Math.PI * r;
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  let off = 0;
  const rings = segments.map((s) => {
    const frac = s.value / total;
    const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}" stroke-width="7"
      stroke-dasharray="${C * frac} ${C}" stroke-dashoffset="${-C * off}" transform="rotate(-90 ${cx} ${cy})" stroke-linecap="butt"/>`;
    off += frac; return seg;
  }).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="7"/>
    ${rings}
    <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="#eaf6f6" font-size="20" font-family="monospace">${total}</text>
    <text x="${cx}" y="${cy + 13}" text-anchor="middle" fill="#88a4a8" font-size="9">设备总数</text></svg>`;
}

const MOCK_ALARMS = [
  ['2号空压机', '严重', '排气压力越限'],
  ['1号冷水机组', '一般', '冷却水温偏高'],
  ['污水提升泵#3', '一般', '到位故障'],
  ['变压器T-02', '严重', '绕组温度过高'],
  ['空压机房风机', '一般', '振动偏大'],
  ['储能PCS#1', '一般', 'SOC 偏低'],
];

export function initOverview() {
  const ovo = document.getElementById('overview-body');
  if (ovo) {
    const online = 70, fault = 8, offline = 22;
    ovo.innerHTML = `
      <div class="ov-donut">${donut([
        { value: online, color: '#63e3eb' }, { value: fault, color: '#ff6b6b' }, { value: offline, color: '#5b7a80' },
      ])}</div>
      <div class="ov-stats">
        <div><i style="background:#63e3eb"></i><span>在线</span><b>${online}</b></div>
        <div><i style="background:#ff6b6b"></i><span>故障</span><b>${fault}</b></div>
        <div><i style="background:#5b7a80"></i><span>离线</span><b>${offline}</b></div>
      </div>`;
  }

  const al = document.getElementById('alarm-body');
  if (al) {
    al.innerHTML = MOCK_ALARMS.map(([name, lvl, msg]) => `
      <div class="al-row ${lvl === '严重' ? 'crit' : ''}">
        <span class="al-dot"></span>
        <div class="al-main"><b>${name}</b><small>${msg}</small></div>
        <span class="al-lv">${lvl}</span>
      </div>`).join('');
  }
}
