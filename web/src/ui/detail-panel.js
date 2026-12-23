// 详情面板：实时值与限值、下级清单(可继续下钻)、数据页入口。所有数值来自快照。
import { LIMITS, deviceMetricAt, getDevice, lineKWAt, series, siteMWAt, workshopMWAt } from '../model/plant-model.mjs';
import { hrefOf, leafPage, pageOfLine, pageOfWorkshop } from '../model/page-manifest.mjs';
import { energy, esc, mw, num, statusText } from '../data/format.js';
import { sparkSvg } from './spark.js';
import { buildingLabel } from '../levels/targets.js';

const HOUR2 = 2 * 3600_000;
const tag = (status) => `<i class="st ${status.toLowerCase()}">${statusText(status)}</i>`;
const kv = (label, value, unit = '', hint = '', cls = '') => `<div class="kv ${cls}"><span>${label}</span><b>${value}${unit ? `<em>${unit}</em>` : ''}</b>${hint ? `<small>${hint}</small>` : ''}</div>`;
const countsText = (c) => `运行 ${c.RUN} · 待机 ${c.IDLE} · 预警 ${c.WARN} · 告警 ${c.ALARM}`;
const trend = (title, site, snap, getter, color) => `<div class="trend"><span>${title} · 近 2 小时</span>${sparkSvg(series(site, snap.t, HOUR2, 36, getter).map((p) => p.v), color)}</div>`;
const row = (code, name, value, status, sub = '') => `<button type="button" class="child" data-code="${code}"><i class="dot ${status.toLowerCase()}"></i><span>${esc(name)}${sub ? `<small>${sub}</small>` : ''}</span><b>${value}</b></button>`;
const limitState = (v, lim) => (v >= lim.alarm ? 'alarm' : v >= lim.warn ? 'warn' : '');

function content(target, snap, meta) {
  const { site } = snap;
  if (target.level === 'device') {
    const d = snap.devices[target.device];
    const def = getDevice(target.device);
    const alarm = snap.alarms.find((a) => a.code === d.code);
    return {
      title: d.name, kind: '设备', sub: d.code, status: d.status, page: leafPage(def),
      body: `${alarm ? `<p class="alert ${d.status.toLowerCase()}">${esc(alarm.text)}</p>` : ''}
        <div class="kvs">
          ${kv('有功功率', num(d.p, 1), 'kW', `额定 ${num(d.ratedKW)} kW`)}
          ${kv('负载率', num(d.load, 1), '%', `${d.voltageKV} kV 供电`)}
          ${kv('温度', num(d.temp, 1), '°C', `预警 ${LIMITS.temperature.warn} · 告警 ${LIMITS.temperature.alarm}`, limitState(d.temp, LIMITS.temperature))}
          ${kv('振动', num(d.vib, 2), 'mm/s', `预警 ${LIMITS.vibration.warn} · 告警 ${LIMITS.vibration.alarm}`, limitState(d.vib, LIMITS.vibration))}
          ${kv('电流', num(d.cur, 1), 'A')}
        </div>
        ${trend('有功功率', site, snap, deviceMetricAt(def, 0), '#67e8f9')}
        ${trend('温度', site, snap, deviceMetricAt(def, 2), '#fbbf24')}
        <div class="pager">
          ${def.no > 1 ? `<button type="button" data-code="${d.line}-D${String(def.no - 1).padStart(2, '0')}">‹ 上一台</button>` : '<span></span>'}
          <span>本线 ${def.no} / 20</span>
          ${def.no < 20 ? `<button type="button" data-code="${d.line}-D${String(def.no + 1).padStart(2, '0')}">下一台 ›</button>` : '<span></span>'}
        </div>`,
    };
  }
  if (target.level === 'line') {
    const l = snap.lines[target.line];
    const def = site.lines.find((x) => x.code === l.code);
    return {
      title: l.name, kind: '产线', sub: `${l.workshopName} · ${l.code}`, status: l.status, page: pageOfLine(l.code),
      body: `<div class="kvs">
          ${kv('有功功率', mw(l.kw, 2), 'MW', `重点设备 ${mw(l.keyKW, 2)} · 其余 ${mw(l.otherKW, 2)}`)}
          ${kv('OEE', num(l.oee, 1), '%', `可用 ${l.availability}% · 性能 ${l.performance}% · 良率 ${l.quality}%`)}
        </div>
        <p class="counts">${countsText(l.counts)}</p>
        ${trend('有功功率', site, snap, lineKWAt(def), '#67e8f9')}
        <h5>重点设备 20 台</h5>
        <div class="children">${def.devices.map((x) => { const d = snap.devices[x.code]; return row(d.code, d.name, `${num(d.p, 0)} kW`, d.status, d.status === 'RUN' ? '' : statusText(d.status)); }).join('')}</div>`,
    };
  }
  if (target.level === 'workshop') {
    const w = snap.workshops[target.workshop];
    const def = site.workshops.find((x) => x.code === w.code);
    return {
      title: w.name, kind: '车间', sub: w.code, status: w.status, page: pageOfWorkshop(w.code),
      body: `<div class="kvs">
          ${kv('有功功率', mw(w.kw), 'MW')}
          ${kv('平均 OEE', num(w.oee, 1), '%')}
        </div>
        <p class="counts">${countsText(w.counts)}</p>
        ${trend('有功功率', site, snap, workshopMWAt(def), '#67e8f9')}
        <h5>产线 3 条</h5>
        <div class="children">${w.lines.map((l) => row(l.code, l.name, `${mw(l.kw, 2)} MW`, l.status, `OEE ${num(l.oee, 1)}%`)).join('')}</div>`,
    };
  }
  if (target.level === 'building') {
    const m = meta[target.building];
    return {
      title: buildingLabel(m), kind: '普通单体', sub: `编号 #${m.index + 1} · ${m.code}`, status: null,
      page: `${site.slug}/power/split`,
      body: `<div class="kvs">
          ${kv('建筑高度', num(m.height, m.height % 1 ? 1 : 0), 'm')}
          ${kv('占地面积', num(Math.round(m.area)), 'm²')}
        </div>
        <p class="note">本单体不单独装表，用电计入「其他单体」。</p>
        <div class="kvs">${kv('其他单体合计', num(snap.power.otherMW, 1), 'MW', `全部普通单体之和 · 园区总负荷 ${num(snap.power.mw, 1)} MW`)}</div>`,
    };
  }
  const today = energy(snap.totals.today.elecMWh);
  return {
    title: site.name, kind: '园区', sub: site.code, status: snap.status, page: site.slug,
    body: `<div class="kvs">
        ${kv('总有功负荷', num(snap.power.mw, 1), 'MW')}
        ${kv('功率因数', num(snap.power.pf, 3))}
        ${kv('蒸汽流量', num(snap.heat.steamTH, 1), 't/h')}
        ${kv('今日电量', today.value, today.unit)}
      </div>
      ${trend('总负荷', site, snap, siteMWAt, '#67e8f9')}
      <h5>车间 5 个</h5>
      <div class="children">${Object.values(snap.workshops).map((w) => row(w.code, w.name, `${mw(w.kw)} MW`, w.status)).join('')}</div>`,
  };
}

export function createDetailPanel({ el, onCode, onClose, embed }) {
  let key = '';
  el.addEventListener('click', (e) => {
    if (e.target.closest('.detail-close')) { onClose(); return; }
    const child = e.target.closest('[data-code]');
    if (child) onCode(child.dataset.code);
  });
  return {
    render(target, snap, meta) {
      const c = content(target, snap, meta);
      const nextKey = JSON.stringify(target);
      const scroll = nextKey === key ? el.querySelector('.detail-body')?.scrollTop || 0 : 0;
      key = nextKey;
      el.innerHTML = `
        <header class="detail-head">
          <div><small>${c.kind}${c.status ? ` · ${tag(c.status)}` : ''}</small><h3>${esc(c.title)}</h3><span>${esc(c.sub)}</span></div>
          <button type="button" class="detail-close" aria-label="关闭详情">×</button>
        </header>
        <div class="detail-body">${c.body}</div>
        <footer><a class="open-page" href="./index.html${hrefOf(c.page)}"${embed ? ' target="_top"' : ''}>打开数据页</a></footer>`;
      el.querySelector('.detail-body').scrollTop = scroll;
    },
  };
}
