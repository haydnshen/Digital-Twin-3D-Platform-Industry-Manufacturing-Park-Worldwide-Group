import { SITES, getSite, FACTOR, METRICS, LIMITS } from '../../model/plant-model.mjs';
import { LEAF_COUNT, PAGES, PAGE_COUNT, getPage, hrefOf, leafPage, pageOfLine, breadcrumb } from '../../model/page-manifest.mjs';
import { esc, icon, num, shape } from '../dom.js';
import { C, domainOf, dot, head, pageAlert, pageLive, panel, siteBranches } from '../parts.js';
import { chipText } from '../live.js';

const snapFor = (ctx, p) => ctx.snapOf(p.site || ctx.site);
const lineDevices = (p) => getSite(p.site).lines.find((l) => l.code === p.code).devices;

function row(ctx, p, open) {
  const snap = p.site ? snapFor(ctx, p) : null;
  const leaf = p.kind === 'device';
  const kids = p.kind === 'line' ? p.leaves : p.children.length;
  const isOpen = open.has(p.id);
  const children = !isOpen ? '' : `<ul>${p.kind === 'line' ? lineDevices(p).map((d) => row(ctx, leafPage(d), open)).join('') : p.children.map((id) => row(ctx, getPage(id), open)).join('')}</ul>`;
  const dom = domainOf(p);
  return `<li data-key="${p.id}" class="${dom ? `d-${dom}` : ''}"><div class="trow${leaf ? ' leaf' : ''}">
    <a href="${hrefOf(p)}"><span class="no">${leaf ? `·${String(p.leafNo).padStart(2, '0')}` : p.no}</span>
      <span class="tx"><span class="tl"><b>${esc(p.title)}</b>${snap ? dot(pageAlert(p, snap)) : ''}<span class="lv v">${snap ? pageLive(p, snap) : ''}</span></span>
      ${leaf ? '' : `<small>${esc(p.desc)}<em>｜${esc(p.type)}</em></small>`}</span></a>
    ${kids && p.id !== 'home' ? `<button type="button" class="tg" data-act="toc-toggle" data-id="${p.id}" aria-expanded="${isOpen}" aria-label="${isOpen ? '收起' : '展开'} ${esc(p.title)}">${icon('down', 18)}<span>${p.kind === 'line' ? `${kids} 台` : kids}</span></button>` : ''}
  </div>${children}</li>`;
}

// 全貌图：77 页 = 77 格
function pageMap(ctx) {
  const cell = (p) => `<i class="${domainOf(p) ? `d-${domainOf(p)}` : ''}${p.site && pageAlert(p, ctx.snapOf(p.site)) === 'ALARM' ? ' hot' : ''}" title="第 ${p.no} 页 ${esc(p.title)}"></i>`;
  const flat = (p) => [p, ...p.children.flatMap((id) => flat(getPage(id)))];
  const groups = siteBranches().map((b) => {
    const [own, ...rest] = [[b.page, ...b.children.filter((p) => !p.children.length)], ...b.children.filter((p) => p.children.length).map(flat)];
    return `<div class="mapcol"><h2>${esc(b.site.short)} <span>第 ${b.page.no}–${b.page.no + flat(b.page).length - 1} 页</span></h2>${[own, ...rest].map((list, i) => `<a href="${hrefOf(i ? list[0] : b.page)}"><span>${i ? esc(list[0].title) : '总览'}</span><span class="cells">${list.map(cell).join('')}</span></a>`).join('')}</div>`;
  }).join('');
  return `<figure class="pmap" aria-label="全部 ${PAGE_COUNT} 页分布">${groups}<figcaption>每一格是一页（共 ${PAGE_COUNT} 页，前 3 页为全貌、目录、数据说明）；红框表示该页当前有告警。</figcaption></figure>`;
}

function search(q) {
  const k = q.trim().toLowerCase();
  if (!k) return '';
  const inTitle = (p) => p.title.toLowerCase().includes(k);
  const pages = PAGES.filter((p) => `${p.title} ${p.desc}`.toLowerCase().includes(k)).sort((a, b) => inTitle(b) - inTitle(a)).map((p) => ({ p, sub: breadcrumb(p).slice(1, -1).map((x) => x.title).join(' › ') || p.desc }));
  const devices = [];
  for (const s of SITES) for (const d of s.devices) {
    if (`${d.name} ${d.code} ${d.lineName} ${d.lineName}${d.name}`.toLowerCase().includes(k)) devices.push({ p: leafPage(d), sub: `${s.short} · ${d.workshopName} · ${d.lineName} · ${d.code}` });
  }
  const all = [...pages, ...devices];
  if (!all.length) return '<p class="hint">没有匹配的页面或设备。可试试「压力机」「B01-F02」「主变」。</p>';
  return `<p class="hint">找到 ${pages.length} 个页面、${devices.length} 台设备${all.length > 50 ? '，仅显示前 50 项' : ''}</p><ul class="hits">${all.slice(0, 50).map(({ p, sub }) => `<li><a href="${hrefOf(p)}"><b>${esc(p.title)}</b><small>${esc(sub)}</small></a></li>`).join('')}</ul>`;
}

export const toc = {
  sites: () => SITES.map((s) => s.code),
  render(ctx) {
    const { open } = ctx.ui;
    const snaps = SITES.map((s) => ctx.snapOf(s.code));
    const alarms = snaps.reduce((n, s) => n + s.alarms.length, 0);
    return `${head('目录', `全部 ${PAGE_COUNT} 页的树状结构；产线页下还挂着 ${LEAF_COUNT} 台设备。`, `<p class="nowline">两园区当前总负荷 <b class="v">${num(snaps.reduce((n, s) => n + s.power.mw, 0), 1)}</b> MW · 告警与预警 <b class="v">${alarms}</b> 条</p>`)}
    <div class="search" data-keep data-key="search"><label>${icon('search', 18)}<span class="sr">搜索页面或设备</span><input type="search" id="toc-q" placeholder="搜索页面、设备名称或编号" autocomplete="off" enterkeyhint="search" value="${esc(ctx.ui.q)}"></label><div id="toc-hits" aria-live="polite">${search(ctx.ui.q)}</div></div>
    ${pageMap(ctx)}
    <div class="tocbar"><button type="button" class="btn small" data-act="toc-all">展开全部 ${PAGE_COUNT} 页</button><button type="button" class="btn small" data-act="toc-none">收起</button></div>
    <ul class="toc">${row(ctx, getPage('home'), open)}</ul>`;
  },
  mount(ctx, root) {
    const input = root.querySelector('#toc-q');
    const hits = root.querySelector('#toc-hits');
    const on = () => { ctx.ui.q = input.value; hits.innerHTML = search(input.value); };
    input.addEventListener('input', on);
  },
};

export const about = {
  sites: (ctx) => [ctx.site],
  render(ctx) {
    const snap = ctx.snap;
    const S = snap.site;
    const ws = Object.values(snap.workshops).reduce((n, w) => n + w.kw, 0) / 1000;
    const state = ctx.liveState(S.code);
    const src = state.ok === true ? (state.source === 'mqtt' ? '后端缓存的 MQTT 读数' : '后端按同一模型推算') : '浏览器按同一模型本地推算';
    const parts = [['5 个车间', ws, C.prod], ['公辅系统', snap.power.puMW, C.power], ['其他单体', snap.power.otherMW, C.muted]];
    const step = (n, t, d) => `<li><span class="n">${n}</span><b>${t}</b><small>${d}</small></li>`;
    return `${head('数据说明', '本页说明屏幕上的数字从哪来、怎么加总、用什么单位。')}
    <p class="notice"><b>全部为模拟数据。</b>不代表任何真实企业、园区或设备的运行情况。</p>
    ${panel('数据从哪来', `<ol class="flowsteps">${step(1, '仿真器', '每 10 秒生成一拍读数')}${step(2, 'MQTT', '按设备与电表发布消息')}${step(3, '后端', '缓存最新读数，提供快照接口')}${step(4, '页面', '逐级汇总后显示')}</ol>
      <p>当前这次读数来自：<b class="v">${src}</b>。后端不可达时页面照常显示，并在顶部标明「本地推算」。</p>
      <p class="hint v">${esc(chipText(S.code))}</p>`)}
    ${panel(`求和规则（以${S.short}此刻为例）`, `<p class="eq"><b class="v">${num(snap.power.mw, 2)}</b> MW = 车间 <span class="v">${num(ws, 2)}</span> + 公辅 <span class="v">${num(snap.power.puMW, 2)}</span> + 其他 <span class="v">${num(snap.power.otherMW, 2)}</span></p>
      <p class="hint">各项四舍五入到 0.01 MW，相加末位可能差 0.01。</p>
      <div class="share" aria-hidden="true">${parts.map(([, v, c]) => `<i style="flex:${v / snap.power.mw} 1 0;background:${c}"></i>`).join('')}</div>
      <ul class="legend">${parts.map(([n, v, c]) => `<li><i style="background:${c}"></i>${n} <b class="v">${num((v / snap.power.mw) * 100, 1)}%</b></li>`).join('')}</ul>
      <ul class="rules"><li>园区 = Σ车间 + 公辅 + 其他单体</li><li>车间 = Σ产线</li><li>产线 = Σ20 台重点设备 + 其余设备汇总表</li></ul>`)}
    ${panel('单位', `<div class="tw"><table class="kv"><tbody>
      <tr><th>园区、车间、产线功率</th><td>MW</td></tr><tr><th>单台设备功率</th><td>kW</td></tr><tr><th>电量</th><td>万kWh</td></tr>
      <tr><th>蒸汽、用水</th><td>t/h</td></tr><tr><th>天然气</th><td>Nm³/h</td></tr><tr><th>计日方式</th><td>按园区当地时间</td></tr></tbody></table></div>`)}
    ${panel('换算与排放因子', `<div class="tw"><table class="kv"><tbody>
      <tr><th>电量换算</th><td>1 万kWh = 10 MWh</td></tr>
      <tr><th>天然气折算</th><td>${FACTOR.gasKwhPerNm3} kWh/Nm³</td></tr><tr><th>蒸汽焓</th><td>${FACTOR.steamGJPerT} GJ/t</td></tr>
      <tr><th>电力碳排因子</th><td>${FACTOR.gridTco2PerMWh} tCO₂/MWh</td></tr><tr><th>天然气碳排因子</th><td>${FACTOR.gasTco2PerNm3} tCO₂/Nm³</td></tr>
      ${METRICS.filter((m) => LIMITS[m.key]).map((m) => `<tr><th>${m.name}限值</th><td>预警 ${LIMITS[m.key].warn} ${m.unit}，告警 ${LIMITS[m.key].alarm} ${m.unit}</td></tr>`).join('')}</tbody></table></div>`)}
    ${panel('规模与其他说明', `<ul class="rules">
      <li>页面上的每台「重点设备」代表一个计量单元（设备组），不是一台单机。</li>
      <li>园区规模 ${SITES.map((s) => s.base.powerMW).join(' / ')} MW 是演示假设。</li>
      <li>地图数据 © OpenStreetMap 贡献者。</li>
      <li>「登录」只供管理员使用，浏览全部 ${PAGE_COUNT} 页与 ${LEAF_COUNT} 台设备无需登录。</li></ul>`)}`;
  },
};
