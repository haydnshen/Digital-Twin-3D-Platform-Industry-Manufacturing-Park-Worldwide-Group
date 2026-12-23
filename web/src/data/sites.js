// 两个园区的静态场景资产(无依赖：启动壳 cockpit-boot.js 与主程序共用)。
export const EAST = 'SITE-EAST-01';
export const DE = 'SITE-DE-01';

export const SITE_ASSETS = Object.freeze({
  [EAST]: {
    slug: 'sz', lat: 31.298, lon: 120.585,
    buildings: 'fixtures/suzhou-industrial-park.geojson', buildingsBytes: 367253,
    roads: 'fixtures/suzhou-industrial-park-roads.geojson', roadsBytes: 228737,
  },
  [DE]: {
    slug: 'de', lat: 50.079, lon: 8.535,
    buildings: 'fixtures/germany-overseas-park.geojson', buildingsBytes: 368106,
    roads: 'fixtures/germany-overseas-park-roads.geojson', roadsBytes: 267916,
  },
});

// ?site= 支持园区编码或 sz/de；缺省时按 ?focus= 的前缀推断
export function resolveSiteCode(params) {
  const raw = String(params.get('site') || '').toUpperCase();
  if (raw === DE || raw === 'DE') return DE;
  if (raw === EAST || raw === 'SZ') return EAST;
  const focus = String(params.get('focus') || '').toUpperCase();
  return focus.startsWith('DE-') || focus === DE ? DE : EAST;
}
