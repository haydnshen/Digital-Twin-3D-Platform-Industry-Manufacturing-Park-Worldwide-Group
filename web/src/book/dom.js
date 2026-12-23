// 小工具：转义、数字格式、图标、原地更新(morph)
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const formats = new Map();
export function num(v, digits = 0) {
  if (!Number.isFinite(v)) return '—';
  let f = formats.get(digits);
  if (!f) formats.set(digits, (f = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })));
  return f.format(v);
}
// 大累计量：≥1 亿用「亿」、≥1 万用「万」
export function big(v) {
  if (Math.abs(v) >= 1e8) return { v: num(v / 1e8, 2), p: '亿' };
  if (Math.abs(v) >= 1e4) return { v: num(v / 1e4, 1), p: '万' };
  return { v: num(v, 0), p: '' };
}

const P = {
  home: '<path d="M3 11l9-7 9 7M5.5 9.5V20h13V9.5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  down: '<path d="M5 9l7 7 7-7"/>',
  cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
};
export const icon = (name, size = 20) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;

// 状态：形状 + 颜色 + 文字三重编码
export const STATUS_TEXT = { RUN: '运行', IDLE: '待机', WARN: '预警', ALARM: '告警' };
const SHAPE = {
  RUN: '<circle cx="5" cy="5" r="4"/>',
  IDLE: '<circle cx="5" cy="5" r="3.2" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  WARN: '<path d="M5 .6L9.8 9.2H.2z"/>',
  ALARM: '<path d="M5 0l5 5-5 5-5-5z"/>',
};
export const shape = (s, size = 10) => `<svg class="sh s-${s}" width="${size}" height="${size}" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">${SHAPE[s]}</svg>`;
export const shapeInner = (s) => SHAPE[s];
export const tag = (s) => `<span class="tag s-${s}">${shape(s)}${STATUS_TEXT[s]}</span>`;

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ── morph：把新 HTML 原地写进旧节点，只改变化的文字与属性(不整页闪烁、不丢焦点) ──
function flash(el) {
  if (!el?.classList?.contains('v') || !el.animate || reducedMotion()) return;
  try { el.animate([{ color: '#8fd6ff', offset: 0 }], { duration: 1100, easing: 'ease-out' }); } catch { /* 旧内核忽略 */ }
}
function syncAttrs(a, b) {
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name) && !(a.nodeName === 'DETAILS' && name === 'open')) a.removeAttribute(name);
  for (const { name, value } of [...b.attributes]) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
}
function morphChildren(a, b) {
  let ac = a.firstChild;
  let bc = b.firstChild;
  while (bc) {
    const bn = bc.nextSibling;
    if (!ac) a.appendChild(bc);
    else if (ac.nodeType !== bc.nodeType || ac.nodeName !== bc.nodeName || (ac.nodeType === 1 && ac.getAttribute('data-key') !== bc.getAttribute('data-key'))) {
      const an = ac.nextSibling; a.replaceChild(bc, ac); ac = an;
    } else {
      if (ac.nodeType !== 1) { if (ac.nodeValue !== bc.nodeValue) { ac.nodeValue = bc.nodeValue; flash(a); } } else if (!ac.hasAttribute('data-keep')) { syncAttrs(ac, bc); morphChildren(ac, bc); } else if (ac.hasAttribute('data-chart')) { ac.setAttribute('aria-label', bc.getAttribute('aria-label')); } // 图表自行重绘，但文字说明要跟着数值走
      ac = ac.nextSibling;
    }
    bc = bn;
  }
  while (ac) { const an = ac.nextSibling; a.removeChild(ac); ac = an; }
}
export function morph(el, html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  morphChildren(el, tpl.content);
}
