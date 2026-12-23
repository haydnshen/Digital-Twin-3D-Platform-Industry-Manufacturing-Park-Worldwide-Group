// 全局搜索：园区 / 车间 / 产线 / 设备(名称与编码) / 建筑。
import { SITES } from '../model/plant-model.mjs';
import { esc } from '../data/format.js';
import { buildingLabel } from '../levels/targets.js';

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
const SITE_ALIAS = { 'SITE-EAST-01': '苏州 华东 sz', 'SITE-DE-01': '德国 欧洲 海外 de' };

export function buildSearchIndex(site, buildings) {
  const items = [];
  const add = (kind, weight, label, sub, keys, value) => items.push({ kind, weight, label, sub, value, name: norm(label), key: norm([label, sub, ...keys].join(' ')) });
  SITES.forEach((s) => add('园区', 6, s.name, s.code === site.code ? '当前园区' : '切换园区', [s.code, s.short, SITE_ALIAS[s.code]], { site: s.code }));
  site.workshops.forEach((w) => {
    add('车间', 5, w.name, w.code, [w.code], { code: w.code });
    w.lines.forEach((l) => {
      add('产线', 4, l.name, `${w.name} · ${l.code}`, [l.code], { code: l.code });
      l.devices.forEach((d) => add('设备', 3, d.name, `${w.name} › ${l.name} · ${d.code}`, [d.code], { code: d.code }));
    });
  });
  buildings.forEach((b) => add('建筑', 1, buildingLabel(b), `单体 #${b.index + 1} · ${b.code}`, [b.code, `#${b.index + 1}`], { building: b.index }));
  return items;
}

export function searchItems(items, query, limit = 30) {
  const tokens = String(query).toLowerCase().split(/[\s›>·]+/).filter(Boolean);
  if (!tokens.length) return [];
  const whole = tokens.join('');
  return items
    .filter((it) => tokens.every((t) => it.key.includes(t)))
    .map((it) => ({ it, score: (it.name === whole ? 100 : it.name.startsWith(whole) ? 60 : it.name.includes(whole) ? 40 : 0) + it.weight }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.it);
}

export function createSearch({ root, items, onPick }) {
  const input = root.querySelector('#search-input');
  const results = root.querySelector('#search-results');
  let hits = [];
  let active = 0;

  function render() {
    const q = input.value.trim();
    hits = searchItems(items(), q);
    active = 0;
    results.innerHTML = !q ? '' : hits.length
      ? hits.map((h, i) => `<button type="button" role="option" data-i="${i}" class="${i === 0 ? 'active' : ''}"><em>${h.kind}</em><span><b>${esc(h.label)}</b><small>${esc(h.sub)}</small></span></button>`).join('')
      : '<p>没有匹配项。可试车间、产线、设备名称，或编码如 B01-F02-D05</p>';
  }
  function close() {
    root.classList.remove('open');
    results.innerHTML = '';
    input.blur();
  }
  function choose(i) {
    const hit = hits[i];
    if (!hit) return;
    input.value = '';
    close();
    onPick(hit.value);
  }
  root.querySelector('#search-toggle').addEventListener('click', () => {
    root.classList.add('open');
    input.focus();
    render();
  });
  root.querySelector('#search-close').addEventListener('click', () => { input.value = ''; close(); });
  input.addEventListener('input', render);
  input.addEventListener('focus', () => { if (input.value) render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') { e.stopPropagation(); input.value = ''; close(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = Math.max(0, Math.min(hits.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
      results.querySelectorAll('button').forEach((b, i) => b.classList.toggle('active', i === active));
      results.querySelectorAll('button')[active]?.scrollIntoView({ block: 'nearest' });
    }
  });
  results.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (b) choose(Number(b.dataset.i));
  });
  document.addEventListener('pointerdown', (e) => {
    if (!root.contains(e.target)) close();
  });
}
