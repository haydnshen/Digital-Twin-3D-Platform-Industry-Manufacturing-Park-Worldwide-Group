// 轻量 SVG 图表：折线(带坐标轴/末点/提示)、迷你线、条形、分段条、仪表、能流图。无第三方库。
import { esc, num, morph } from './dom.js';

const registry = new Map(); // id -> draw(width)
const hovers = new Map(); // id -> hover data
export function resetCharts() { registry.clear(); hovers.clear(); hideTip(); }

// 页面 render() 里调用：返回占位元素，挂载后按实际宽度绘制
export function chart(id, height, draw, label, cls = '', role = 'img') {
  registry.set(id, draw);
  return `<div class="chart ${cls}" data-chart="${id}" data-keep role="${role}" aria-label="${esc(label)}" style="min-height:${height}px"></div>`;
}
export function paintCharts(root) {
  for (const el of root.querySelectorAll('[data-chart]')) {
    const draw = registry.get(el.dataset.chart);
    const width = Math.floor(el.clientWidth);
    if (!draw || width < 40) continue;
    const out = draw(width);
    const svg = typeof out === 'string' ? out : out.svg;
    if (el.__svg !== svg) { morph(el, svg); el.__svg = svg; el.style.minHeight = '0'; }
    if (out.hover) {
      hovers.set(el.dataset.chart, out.hover);
      if (!el.hasAttribute('tabindex')) { el.tabIndex = 0; el.dataset.hover = '1'; el.setAttribute('role', 'group'); }
      if (tipFor === el) showAt(el, tipIndex);
    }
  }
}

function niceTicks(lo, hi, n = 4) {
  if (!(hi > lo)) { hi = lo + 1; lo -= 1; }
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.75);
  const a = Math.floor(lo / step) * step;
  const b = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = a; v <= b + step / 2; v += step) ticks.push(Number(v.toFixed(10)));
  return { ticks, lo: a, hi: ticks[ticks.length - 1], dec: Math.max(0, -Math.floor(Math.log10(step) + 1e-9) + (step / mag === 2.5 ? 1 : 0)) };
}
const f1 = (v) => Math.round(v * 10) / 10;

/** spec: { x0,x1, xTicks:[{x,label}], series:[{name,color,points:[{x,v}],muted}], unit, digits, limits:[{v,label,tone}], xName(x), pending } */
export function lineChart(spec, width, height) {
  const { series, limits = [], unit = '', digits = 1 } = spec;
  const vals = series.flatMap((s) => s.points.map((p) => p.v)).concat(limits.map((l) => l.v)).filter(Number.isFinite);
  if (!vals.length) return `<svg width="${width}" height="${height}"><text x="${width / 2}" y="${height / 2}" text-anchor="middle" class="ax">曲线计算中…</text></svg>`;
  let lo = Math.min(...vals); let hi = Math.max(...vals);
  const pad = (hi - lo || Math.abs(hi) * 0.02 || 1) * 0.08;
  const t = niceTicks(lo - pad < 0 && lo >= 0 ? 0 : lo - pad, hi + pad, height > 220 ? 5 : height >= 180 ? 4 : 3);
  const labels = t.ticks.map((v) => num(v, t.dec));
  const L = Math.max(...labels.map((s) => s.length)) * 7.6 + 8;
  const R = 10; const T = 22; const B = 24;
  const W = width - L - R; const H = height - T - B;
  const X = (x) => L + ((x - spec.x0) / (spec.x1 - spec.x0)) * W;
  const Y = (v) => T + H - ((v - t.lo) / (t.hi - t.lo)) * H;
  let o = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><text x="0" y="11" class="ax">${esc(unit)}</text>`;
  t.ticks.forEach((v, i) => { o += `<line class="grid" x1="${L}" x2="${width - R}" y1="${f1(Y(v))}" y2="${f1(Y(v))}"/><text class="ax" x="${L - 6}" y="${f1(Y(v)) + 4}" text-anchor="end">${labels[i]}</text>`; });
  for (const k of spec.xTicks) {
    const x = X(k.x);
    o += `<text class="ax" x="${f1(x)}" y="${height - 6}" text-anchor="${x > width - 24 ? 'end' : x < L + 16 ? 'start' : 'middle'}">${esc(k.label)}</text>`;
  }
  for (const l of limits) o += `<line class="limit ${l.tone || ''}" x1="${L}" x2="${width - R}" y1="${f1(Y(l.v))}" y2="${f1(Y(l.v))}"/><text class="ax" x="${width - R}" y="${f1(Y(l.v)) - 4}" text-anchor="end">${esc(l.label)}</text>`;
  for (const s of series) {
    const pts = s.points.filter((p) => Number.isFinite(p.v));
    if (!pts.length) continue;
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${f1(X(p.x))} ${f1(Y(p.v))}`).join('');
    if (s.area && pts.length > 1) o += `<path d="${d}L${f1(X(pts[pts.length - 1].x))} ${T + H}L${f1(X(pts[0].x))} ${T + H}Z" fill="${s.color}" opacity="0.09"/>`;
    o += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.muted ? 1.5 : 2}" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (!s.muted) {
      const p = pts[pts.length - 1]; const x = X(p.x); const y = Y(p.v);
      o += `<circle cx="${f1(x)}" cy="${f1(y)}" r="4.5" fill="${s.color}" class="ring"/>`;
      o += `<text class="end" x="${width - R}" y="11" text-anchor="end"><tspan fill="${s.color}">● </tspan>当前 ${num(p.v, digits)}</text>`;
    }
  }
  o += `<line class="xh" x1="0" x2="0" y1="${T}" y2="${T + H}" data-keep style="display:none"/></svg>`;
  const xs = [...new Set(series.flatMap((s) => s.points.filter((p) => Number.isFinite(p.v)).map((p) => p.x)))].sort((a, b) => a - b);
  return {
    svg: o,
    hover: {
      px: xs.map(X),
      title: (i) => spec.xName(xs[i]),
      rows: (i) => series.map((s) => {
        let best = null;
        for (const p of s.points) if (Number.isFinite(p.v) && (!best || Math.abs(p.x - xs[i]) < Math.abs(best.x - xs[i]))) best = p;
        return best && Math.abs(best.x - xs[i]) <= (spec.x1 - spec.x0) / 60 ? { name: s.name, color: s.color, value: `${num(best.v, digits)} ${unit}` } : null;
      }).filter(Boolean),
    },
  };
}

// 图的数据表(无障碍与精确读数)
export function dataTable(spec, every = 1) {
  const base = spec.series[0].points;
  const xs = [...new Set(spec.series.flatMap((s) => s.points.map((p) => p.x)))].sort((a, b) => a - b).filter((_, i) => i % every === 0);
  if (!base.length) return '';
  const head = spec.series.map((s) => `<th>${esc(s.name)}</th>`).join('');
  const rows = xs.map((x) => `<tr><th scope="row">${esc(spec.xName(x))}</th>${spec.series.map((s) => { const p = s.points.find((q) => q.x === x); return `<td>${p ? num(p.v, spec.digits) : '—'}</td>`; }).join('')}</tr>`).join('');
  return `<details class="dt"><summary>查看数据表（${esc(spec.unit)}）</summary><div class="tw"><table><thead><tr><th>时刻</th>${head}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

export function sparkline(values, color, w = 112, h = 36) {
  const pts = values.map((v, i) => [i, v]).filter((p) => Number.isFinite(p[1]));
  if (pts.length < 2) return `<svg class="spark" width="${w}" height="${h}" aria-hidden="true"><line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" class="grid"/></svg>`;
  const vs = pts.map((p) => p[1]);
  const lo = Math.min(...vs); const span = Math.max(...vs) - lo || 1;
  const X = (i) => 2 + (i / (values.length - 1)) * (w - 8);
  const Y = (v) => h - 4 - ((v - lo) / span) * (h - 8);
  const d = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${f1(X(i))} ${f1(Y(v))}`).join('');
  const last = pts[pts.length - 1];
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${f1(X(last[0]))}" cy="${f1(Y(last[1]))}" r="3" fill="${color}"/></svg>`;
}

/** items: [{name, value, href?}] 水平条形清单；条长按最大值 */
export function barList(items, { unit, digits = 1, total }) {
  const max = Math.max(...items.map((i) => i.value)) || 1;
  const sum = total ?? items.reduce((n, i) => n + i.value, 0);
  return `<ul class="bars">${items.map((i) => {
    const inner = `<span class="bn">${esc(i.name)}${i.href ? '<span class="go" aria-hidden="true"> ›</span>' : ''}</span><span class="bv"><b class="v">${num(i.value, digits)}</b> ${esc(unit)}<small>${num((i.value / sum) * 100, 1)}%</small></span><span class="bt"><i style="width:${f1((i.value / max) * 100)}%"></i></span>`;
    return `<li>${i.href ? `<a href="${i.href}">${inner}</a>` : `<div>${inner}</div>`}</li>`;
  }).join('')}</ul>`;
}

/** 单条分段占比条 + 图例 */
export function shareBar(parts, unit, digits = 1) {
  const sum = parts.reduce((n, p) => n + p.value, 0) || 1;
  return `<div class="share" role="img" aria-label="${esc(parts.map((p) => `${p.name} ${num(p.value, digits)} ${unit}`).join('，'))}">${parts.map((p) => `<i style="flex:${p.value / sum} 1 0;background:${p.color}"></i>`).join('')}</div>
  <ul class="legend">${parts.map((p) => `<li><i style="background:${p.color}"></i>${esc(p.name)} <b class="v">${num(p.value, digits)}</b> ${esc(unit)}</li>`).join('')}</ul>`;
}

/** 半圆仪表 */
export function gauge({ value, min, max, digits, unit, color, label, lo, hi }) {
  const k = Math.max(0, Math.min(1, (value - min) / (max - min)));
  const R = 52; const cx = 64; const cy = 62;
  const pt = (f) => `${f1(cx - R * Math.cos(Math.PI * f))} ${f1(cy - R * Math.sin(Math.PI * f))}`;
  return `<svg class="gauge" viewBox="-4 0 136 84" role="img" aria-label="${esc(label)} ${num(value, digits)} ${esc(unit)}">
  <path d="M${pt(0)}A${R} ${R} 0 0 1 ${pt(1)}" class="gt"/>
  <path d="M${pt(0)}A${R} ${R} 0 0 1 ${pt(Math.max(0.005, k))}" fill="none" stroke="${color}" stroke-width="7"/>
  <text x="64" y="56" text-anchor="middle" class="gv">${num(value, digits)}</text><text x="64" y="72" text-anchor="middle" class="ax">${esc(unit)}</text>
  <text x="12" y="80" text-anchor="middle" class="ax">${esc(lo ?? num(min, 0))}</text><text x="113" y="80" text-anchor="middle" class="ax">${esc(hi ?? num(max, 0))}</text></svg>`;
}

/** 能流图：sources/targets:[{name,value,color}]，links:[{from,to,value}] */
export function sankey({ sources, targets, links, unit, digits = 1 }, width, height) {
  const narrow = width < 520;
  const LW = narrow ? 78 : 128; const RW = narrow ? 92 : 150; const NW = 10; const GAP = 26;
  const total = sources.reduce((n, s) => n + s.value, 0) || 1;
  const k = (height - GAP * (Math.max(sources.length, targets.length) - 1) - 8) / total;
  const place = (list) => {
    const h = list.reduce((n, x) => n + Math.max(2, x.value * k), 0) + GAP * (list.length - 1);
    let y = (height - h) / 2;
    return list.map((x) => { const n = { ...x, y, h: Math.max(2, x.value * k), used: 0 }; y += n.h + GAP; return n; });
  };
  const S = place(sources); const T = place(targets);
  const x0 = LW + NW; const x1 = width - RW - NW; const mx = (x0 + x1) / 2;
  let o = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`;
  for (const l of links) {
    const a = S[l.from]; const b = T[l.to]; const h = Math.max(1, l.value * k);
    const ya = a.y + a.used; const yb = b.y + b.used; a.used += h; b.used += h;
    o += `<path class="flow" d="M${x0} ${f1(ya)}C${mx} ${f1(ya)} ${mx} ${f1(yb)} ${x1} ${f1(yb)}L${x1} ${f1(yb + h)}C${mx} ${f1(yb + h)} ${mx} ${f1(ya + h)} ${x0} ${f1(ya + h)}Z" fill="${a.color}"><title>${esc(a.name)} → ${esc(b.name)} ${num(l.value, digits)} ${esc(unit)}</title></path>`;
  }
  const label = (n, x, anchor) => {
    const cy = n.y + n.h / 2;
    return `<text class="nl" x="${x}" y="${f1(cy - 3)}" text-anchor="${anchor}">${esc(n.name)}</text><text class="nv" x="${x}" y="${f1(cy + 13)}" text-anchor="${anchor}">${num(n.value, digits)} ${esc(unit)}</text>`;
  };
  for (const n of S) o += `<rect x="${LW}" y="${f1(n.y)}" width="${NW}" height="${f1(n.h)}" rx="2" fill="${n.color}"/>${label(n, LW - 8, 'end')}`;
  for (const n of T) o += `<rect x="${x1}" y="${f1(n.y)}" width="${NW}" height="${f1(n.h)}" rx="2" fill="${n.color || '#8493a3'}"/>${label(n, x1 + NW + 8, 'start')}`;
  return `${o}</svg>`;
}

// ── 提示框与十字线(触摸、鼠标、键盘) ──
let tip; let tipFor = null; let tipIndex = 0;
export function hideTip() {
  if (tipFor) { const x = tipFor.querySelector('.xh'); if (x) x.style.display = 'none'; }
  tipFor = null;
  if (tip) tip.hidden = true;
}
function showAt(el, index) {
  const h = hovers.get(el.dataset.chart);
  if (!h || !h.px.length) return hideTip();
  const i = Math.max(0, Math.min(h.px.length - 1, index));
  tipFor = el; tipIndex = i;
  const line = el.querySelector('.xh');
  if (line) { line.style.display = ''; line.setAttribute('x1', h.px[i]); line.setAttribute('x2', h.px[i]); }
  tip ||= document.body.appendChild(Object.assign(document.createElement('div'), { className: 'tip' }));
  tip.setAttribute('role', 'status');
  const add = (cls, text, parent) => { const d = parent.appendChild(document.createElement('span')); d.className = cls; d.textContent = text; return d; };
  tip.textContent = '';
  add('tt', h.title(i), tip);
  for (const r of h.rows(i)) { const row = add('tr', '', tip); add('tk', '', row).style.background = r.color; add('tvv', r.value, row); add('tn', r.name, row); }
  tip.hidden = false;
  const box = el.getBoundingClientRect();
  const x = box.left + h.px[i];
  const w = tip.offsetWidth;
  tip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, x > window.innerWidth / 2 ? x - w - 10 : x + 10))}px`;
  tip.style.top = `${Math.max(8, box.top + 8)}px`;
}
function nearest(el, clientX) {
  const h = hovers.get(el.dataset.chart);
  if (!h) return 0;
  const x = clientX - el.getBoundingClientRect().left;
  let best = 0;
  h.px.forEach((p, i) => { if (Math.abs(p - x) < Math.abs(h.px[best] - x)) best = i; });
  return best;
}
export function initTooltips() {
  const on = (e) => { const el = e.target.closest?.('[data-hover]'); if (el) showAt(el, nearest(el, e.clientX)); else if (e.type === 'pointerdown') hideTip(); };
  document.addEventListener('pointermove', on, { passive: true });
  document.addEventListener('pointerdown', on, { passive: true });
  document.addEventListener('pointerout', (e) => { if (e.pointerType === 'mouse' && tipFor && !tipFor.contains(e.relatedTarget)) hideTip(); });
  window.addEventListener('scroll', hideTip, { passive: true });
  document.addEventListener('keydown', (e) => {
    const el = e.target.closest?.('[data-hover]');
    if (!el) return;
    if (e.key === 'Escape') hideTip();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault(); e.stopPropagation();
      const len = hovers.get(el.dataset.chart)?.px.length || 1;
      showAt(el, tipFor === el ? tipIndex + (e.key === 'ArrowLeft' ? -1 : 1) : len - 1);
    }
  }, true);
}
