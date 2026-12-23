// 实时数据客户端：先用本地推算立即出图，再向后端取 /api/live/snapshot；失败则继续本地推算。
import { buildSnapshot, getSite, localSnapshot, quantize } from '../model/plant-model.mjs';

const POLL_MS = 10_000;
const TIMEOUT_MS = 6_000;
const states = new Map();
let watched = [];
let timer = 0;
let notify = () => {};

function state(code) {
  let s = states.get(code);
  if (!s) states.set(code, (s = { snap: localSnapshot(code), ok: null, at: Date.now(), ageSec: 0, source: 'local', fetchedAt: 0, busy: false }));
  return s;
}
export function liveState(code) {
  const s = state(code);
  // 未在轮询中的园区(例如只为目录上的告警点)超过一拍就本地补算
  if (!watched.includes(code) && Date.now() - s.fetchedAt > POLL_MS * 2 && quantize() !== s.snap.t) {
    s.snap = localSnapshot(code); s.ok = null; s.source = 'local';
  }
  return s;
}
export const snapOf = (code) => liveState(code).snap;

async function pull(code) {
  const s = state(code);
  if (s.busy) return;
  s.busy = true;
  s.fetchedAt = Date.now();
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`./api/live/snapshot?site=${encodeURIComponent(code)}`, { signal: ctl.signal, cache: 'no-store', headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (!body?.raw || !Array.isArray(body.raw[getSite(code).meterCode]) || !Number.isFinite(body.t)) throw new Error('bad payload');
    s.snap = buildSnapshot(code, body.raw, body.t);
    s.ok = true; s.at = Date.now(); s.ageSec = Math.max(0, Number(body.ageSec) || 0); s.source = body.source === 'mqtt' ? 'mqtt' : 'model';
  } catch {
    s.snap = localSnapshot(code);
    s.ok = false; s.at = Date.now(); s.source = 'local';
  } finally {
    clearTimeout(to);
    s.busy = false;
  }
  if (watched.includes(code)) notify();
}

function tick() { watched.forEach(pull); }
function start() {
  clearInterval(timer);
  timer = 0;
  if (!document.hidden && watched.length) timer = setInterval(tick, POLL_MS);
}
export function watch(codes) {
  watched = [...codes];
  if (document.hidden) return;
  for (const c of watched) if (Date.now() - state(c).fetchedAt >= POLL_MS) pull(c);
  if (!timer) start();
}
export function initLive(onChange) {
  notify = onChange;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearInterval(timer); timer = 0; } else { tick(); start(); }
  });
}
export function chipText(code) {
  const s = liveState(code);
  if (s.ok === true) return `模拟数据 · ${Math.max(0, Math.floor(s.ageSec + (Date.now() - s.at) / 1000))} 秒前更新`;
  if (s.ok === false) return '模拟数据 · 后端暂不可达，本地推算';
  return '模拟数据 · 本地推算，连接中';
}
