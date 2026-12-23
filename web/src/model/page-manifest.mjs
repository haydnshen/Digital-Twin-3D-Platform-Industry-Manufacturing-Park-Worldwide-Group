// ==========================================================================
// 页面清单「唯一真源」：目录、页码、面包屑、上一页/下一页、测试全部由它生成。
// 编号页 = 有独立内容的页面(深度优先顺序)；600 台设备为「叶子页」，挂在所属产线页下，不占页码。
// 路由：#/<id>，如 #/sz/prod/b01/f02；设备叶子 #/sz/prod/b01/f02/d05
// ==========================================================================
import { SITES } from './plant-model.mjs';

const pages = [];
function add(parent, id, title, desc, type, kind, extra = {}) {
  const p = { id, no: pages.length + 1, title, desc, type, kind, parent: parent?.id ?? null, depth: parent ? parent.depth + 1 : 0, children: [], ...extra };
  pages.push(p);
  parent?.children.push(id);
  return p;
}
const home = add(null, 'home', '全貌', '两个园区的实时总览与全部页面入口', '实时卡片 + 目录', 'home');
add(home, 'toc', '目录', '全部页面的树状结构与页码', '页面树', 'toc');
add(home, 'about', '数据说明', '数据从哪来、怎么算、口径是什么', '说明 + 换算表', 'about');
for (const s of SITES) {
  const x = { site: s.code };
  const S = add(home, s.slug, s.name, `${s.tag}，电力、能源、热网、生产一页看全`, '实时卡片 + 曲线', 'site', x);
  add(S, `${s.slug}/3d`, '三维鸟瞰', '从园区飞到车间、产线、设备的三维场景', '三维场景', 'scene', x);
  add(S, `${s.slug}/alarms`, '告警中心', '当前全部告警与预警，点开直达设备', '列表', 'alarms', x);
  const P = add(S, `${s.slug}/power`, '电力', '总负荷、功率因数、主变负载', '实时卡片 + 曲线', 'power', x);
  add(P, `${P.id}/load`, '负荷曲线', '今日与昨日 24 小时负荷对比', '曲线', 'power-load', x);
  add(P, `${P.id}/transformers`, '主变压器', '4 台主变的实时负载率与油温', '仪表 + 表格', 'power-transformers', x);
  add(P, `${P.id}/split`, '用电分项', '各车间、公辅、其他单体用电占比', '条形图 + 表格', 'power-split', x);
  add(P, `${P.id}/quality`, '电能质量', '电压、频率、谐波、不平衡度', '仪表 + 曲线', 'power-quality', x);
  const E = add(S, `${s.slug}/energy`, '综合能源', '电、气、冷、水与碳排总账', '实时卡片 + 能流图', 'energy', x);
  add(E, `${E.id}/gas`, '天然气', '燃气流量与去向', '曲线 + 表格', 'energy-gas', x);
  add(E, `${E.id}/cold`, '供冷', '冷水机组出力与能效比', '仪表 + 表格', 'energy-cold', x);
  add(E, `${E.id}/water`, '用水', '用水流量与去向', '曲线 + 表格', 'energy-water', x);
  add(E, `${E.id}/carbon`, '碳排', '今日与本年累计碳排及构成', '实时卡片 + 构成', 'energy-carbon', x);
  const H = add(S, `${s.slug}/heat`, '热网', '蒸汽流量、压力、温度', '实时卡片 + 曲线', 'heat', x);
  add(H, `${H.id}/balance`, '蒸汽平衡', '蒸汽从锅炉到各车间的分配', '条形图 + 表格', 'heat-balance', x);
  add(H, `${H.id}/stations`, '换热站', '3 座换热站供回水温度与压差', '仪表 + 表格', 'heat-stations', x);
  const M = add(S, `${s.slug}/prod`, '生产', '5 个车间、15 条产线、300 台重点设备', '实时卡片 + 状态图', 'prod', x);
  for (const w of s.workshops) {
    const W = add(M, `${M.id}/b0${w.index + 1}`, w.name, `${w.lines.map((l) => l.name).join('、')}`, '产线卡片 + 曲线', 'workshop', { ...x, code: w.code });
    for (const l of w.lines) add(W, `${W.id}/f0${l.index + 1}`, l.name, '20 台重点设备逐台状态，点开看单台', '设备图 + 表格', 'line', { ...x, code: l.code, leaves: l.devices.length });
  }
}
export const PAGES = pages;
export const PAGE_COUNT = pages.length;
export const LEAF_COUNT = pages.reduce((n, p) => n + (p.leaves || 0), 0);
const BY_ID = new Map(pages.map((p) => [p.id, p]));
const LINE_PAGE = new Map(pages.filter((p) => p.kind === 'line').map((p) => [p.code, p]));
const WORKSHOP_PAGE = new Map(pages.filter((p) => p.kind === 'workshop').map((p) => [p.code, p]));
export const getPage = (id) => BY_ID.get(id) || null;
export const pageOfLine = (code) => LINE_PAGE.get(code) || null;
export const pageOfWorkshop = (code) => WORKSHOP_PAGE.get(code) || null;
const siteByCode = new Map(SITES.map((s) => [s.code, s]));

// 设备叶子页(虚拟页)：no 沿用产线页码，leafNo 为线内序号
export function leafPage(device) {
  const line = LINE_PAGE.get(device.line);
  return { id: `${line.id}/d${String(device.no).padStart(2, '0')}`, no: line.no, leafNo: device.no, leafTotal: line.leaves, title: device.name, desc: `${device.workshopName} ${device.lineName}`, type: '实时读数 + 曲线', kind: 'device', parent: line.id, depth: line.depth + 1, children: [], site: device.site, code: device.code };
}
// 由 hash 解析页面；无法识别时返回 null(由界面显示「没有这一页」并给出目录入口)
export function resolveRoute(hash) {
  let path = String(hash || '').replace(/^#?\/?/, '').split('?')[0];
  try { path = decodeURIComponent(path); } catch { return null; } // 残缺的 % 编码
  const id = path.replace(/\/+$/, '').toLowerCase() || 'home';
  if (BY_ID.has(id)) return BY_ID.get(id);
  const m = id.match(/^(.*)\/d(\d{2})$/);
  const line = m && BY_ID.get(m[1]);
  if (line?.kind !== 'line') return null;
  const device = siteByCode.get(line.site).lines.find((l) => l.code === line.code).devices[Number(m[2]) - 1];
  return device ? leafPage(device) : null;
}
export function breadcrumb(page) {
  const trail = [page];
  for (let p = page; p.parent; ) { p = BY_ID.get(p.parent); trail.unshift(p); }
  return trail;
}
// 翻页：编号页按页码翻；设备叶子在本线 20 台内翻，翻到头回到产线页 / 下一编号页
export function neighbors(page) {
  if (page.kind === 'device') {
    const line = BY_ID.get(page.parent);
    const at = (n) => (n >= 1 && n <= page.leafTotal ? resolveRoute(`${line.id}/d${String(n).padStart(2, '0')}`) : null);
    return { prev: at(page.leafNo - 1) || line, next: at(page.leafNo + 1) || pages[line.no] || null };
  }
  return { prev: pages[page.no - 2] || null, next: pages[page.no] || null };
}
export const pageLabel = (p) => (p.kind === 'device' ? `第 ${p.no} 页 · 设备 ${p.leafNo}/${p.leafTotal}` : `第 ${p.no} / ${PAGE_COUNT} 页`);
export const hrefOf = (p) => `#/${typeof p === 'string' ? p : p.id}`;
