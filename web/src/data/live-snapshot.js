// 页面上所有动态数值的唯一来源：后端实时快照；不可达时用同一套模型本地推算(口径一致)。
import { buildSnapshot, localSnapshot, TICK_MS } from '../model/plant-model.mjs';

export function createLiveSource(siteCode) {
  let snapshot = localSnapshot(siteCode);
  let timer = null;
  let retryAt = 0;
  let failures = 0;
  let seq = 0;
  const listeners = new Set();

  async function fetchRemote() {
    if (Date.now() < retryAt) return null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(`./api/live/snapshot?site=${encodeURIComponent(siteCode)}`, { cache: 'no-store', signal: controller.signal });
      if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) throw new Error(`snapshot ${res.status}`);
      const body = await res.json();
      if (!body?.raw || (body.site && body.site !== siteCode)) throw new Error('snapshot shape');
      const next = buildSnapshot(siteCode, body.raw, body.t);
      failures = 0;
      return next;
    } catch {
      // 接口缺失/未部署时逐步放慢重试，页面继续按同一模型推算
      failures += 1;
      retryAt = Date.now() + Math.min(300_000, TICK_MS * 2 ** failures) - 500;
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function tick() {
    clearTimeout(timer);
    if (document.hidden) return;
    const mine = ++seq;
    const remote = await fetchRemote();
    if (mine !== seq) return;
    snapshot = remote || localSnapshot(siteCode);
    listeners.forEach((fn) => fn(snapshot));
    timer = setTimeout(tick, TICK_MS - (Date.now() % TICK_MS) + 250);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer);
    else tick();
  });

  return {
    get current() { return snapshot; },
    subscribe(fn) { listeners.add(fn); fn(snapshot); return () => listeners.delete(fn); },
    start: tick,
  };
}
