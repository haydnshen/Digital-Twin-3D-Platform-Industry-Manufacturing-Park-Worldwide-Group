// 三维驾驶舱启动壳：不依赖 three.js。首屏即显示海报与真实进度，再动态加载主程序。
import { SITE_ASSETS, resolveSiteCode } from './data/sites.js';
import { postTwin } from './core/embed.js';

const params = new URLSearchParams(location.search);
const siteCode = resolveSiteCode(params);
const asset = SITE_ASSETS[siteCode];
const root = document.documentElement;
root.dataset.site = asset.slug;
if (params.get('embed') === '1') root.classList.add('embed');
if (params.get('poster') === '1') root.classList.add('poster');

const boot = document.getElementById('boot');
const bar = boot.querySelector('.boot-bar i');
const phaseEl = boot.querySelector('.boot-phase');
const pctEl = boot.querySelector('.boot-pct');
const poster = boot.querySelector('.boot-poster');
poster.style.backgroundImage = `url("./posters/${asset.slug}.webp")`;
boot.querySelector('.boot-data').href = `./index.html#/${asset.slug}`;
boot.querySelector('.boot-retry').addEventListener('click', () => location.reload());

// 阶段权重；每个阶段的完成度来自真实事件(脚本到达、字节流、首帧)
const PHASES = [
  ['engine', '引擎下载', 40],
  ['renderer', '渲染器', 10],
  ['buildings', '园区建筑', 28],
  ['roads', '路网', 12],
  ['frame', '首帧', 10],
];
const done = Object.fromEntries(PHASES.map(([k]) => [k, 0]));
let lastPct = -1;
let lastText = '';
let failed = false;

function paint() {
  if (failed) return;
  const pct = Math.floor(PHASES.reduce((n, [k, , w]) => n + w * done[k], 0));
  const current = PHASES.find(([k]) => done[k] < 1);
  const text = current ? current[1] : '完成';
  if (pct === lastPct && text === lastText) return;
  lastPct = pct;
  lastText = text;
  bar.style.width = `${pct}%`;
  pctEl.textContent = `${pct}%`;
  phaseEl.textContent = text;
  postTwin('progress', { pct, text });
}
function progress(key, fraction) {
  done[key] = Math.max(done[key], Math.min(1, fraction));
  paint();
}

function fail(message, title = '三维加载失败') {
  if (failed) return;
  failed = true;
  boot.hidden = false;
  boot.classList.remove('gone');
  boot.classList.add('failed');
  boot.querySelector('.boot-title').textContent = title;
  phaseEl.textContent = message || '请重试，或直接查看数据页';
  pctEl.textContent = '';
  boot.querySelector('.boot-retry').hidden = false;
  postTwin('error', { text: `${title}：${message || ''}` });
}

function finish() {
  if (failed) return;
  boot.classList.add('gone');
  setTimeout(() => { if (!failed) boot.hidden = true; }, 500);
}

async function fetchJson(url, expected, key) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`场景数据读取失败 (${res.status})`);
  if (!res.body?.getReader) {
    const json = await res.json();
    progress(key, 0.8);
    return json;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) break;
    chunks.push(value);
    received += value.length;
    progress(key, 0.8 * Math.min(1, received / expected));
  }
  const json = JSON.parse(await new Blob(chunks).text());
  progress(key, 0.8);
  return json;
}

// 引擎脚本分包逐个到达时推进进度
function watchScripts() {
  if (typeof PerformanceObserver !== 'function') return () => {};
  let n = 0;
  const seen = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (e.initiatorType === 'script' || /\.(js|mjs)(\?|$)/.test(e.name)) {
        n += 1;
        progress('engine', Math.min(0.9, 1 - 0.65 ** n));
      }
    }
  });
  try { seen.observe({ type: 'resource' }); } catch { return () => {}; }
  return () => seen.disconnect();
}

async function run() {
  paint();
  const stopWatch = watchScripts();
  const geo = Promise.all([
    fetchJson(`./${asset.buildings}`, asset.buildingsBytes, 'buildings'),
    fetchJson(`./${asset.roads}`, asset.roadsBytes, 'roads'),
  ]);
  geo.catch(() => {}); // 失败在下面统一处理，避免未捕获告警
  const engine = await import('./main.js');
  stopWatch();
  progress('engine', 1);
  const [buildings, roads] = await geo;
  await engine.start({ params, siteCode, buildings, roads, progress, fail });
  progress('frame', 1);
  finish();
}

run().catch((err) => {
  console.warn('[cockpit] boot failed:', err);
  fail(/fetch|import|Failed|load/i.test(err?.message || '') ? '网络异常，资源没有下载完整' : (err?.message || '未知错误'));
});
