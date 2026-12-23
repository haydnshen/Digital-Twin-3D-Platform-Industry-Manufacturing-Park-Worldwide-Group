// 趋势历史点：同一时刻的值恒定，按绝对时间缓存；分片计算，不卡首屏与滚动。
const memo = new Map(); // key -> Map(t -> v)
let queue = [];
let timer = 0;
let ready = () => {};

export const onHistory = (fn) => { ready = fn; };
export function dropPending() { queue = []; clearTimeout(timer); timer = 0; }

function work() {
  const t0 = performance.now();
  while (queue.length && performance.now() - t0 < 12) {
    const job = queue.shift();
    if (!job.map.has(job.t)) job.map.set(job.t, job.fn(job.t));
  }
  if (queue.length) timer = setTimeout(work, 0);
  else { timer = 0; ready(); }
}

// 返回与 times 等长的数组；未算好的位置为 undefined，算完后回调一次重绘
export function history(key, times, fn) {
  let map = memo.get(key);
  if (!map) memo.set(key, (map = new Map()));
  if (map.size > 700) for (const k of [...map.keys()].sort((a, b) => a - b).slice(0, 300)) map.delete(k);
  let missing = false;
  for (const t of times) {
    if (!map.has(t) && !queue.some((j) => j.map === map && j.t === t)) queue.push({ map, t, fn });
    if (!map.has(t)) missing = true;
  }
  if (missing && !timer) timer = setTimeout(work, 40);
  return times.map((t) => map.get(t));
}
