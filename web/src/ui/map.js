import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { DEMO_SITE_DIRECTORY } from '../data/site-scenes.js';

const apiBase = () => (location.port === '5174' ? `${location.protocol}//${location.hostname}:3000` : '');

export const FALLBACK_SITE_CANDIDATES = [
  ...DEMO_SITE_DIRECTORY,
];

const STORAGE_SITES = 'digitalTwin.siteCatalog.v1';
const STORAGE_DEMO = 'digitalTwin.useDemoSites.v1';

let map = null;
let siteLayer = null;
let searchLayer = null;
let modal = null;
let enterCb = null;
let pendingSite = null;
let confirmBtn = null;
let backListBtn = null;
let mapSearchInput = null;
let mapResults = null;
let catalogSummary = null;

function normalize(v) {
  return String(v || '').trim().toLowerCase();
}

function siteMatches(site, q) {
  const term = normalize(q);
  if (!term) return false;
  return [site.siteCode, site.name, site.region, site.address, ...(site.keywords || [])]
    .filter(Boolean)
    .map((x) => String(x).toLowerCase())
    .some((x) => x.includes(term) || term.includes(x));
}

function fallbackSites(q) {
  if (!useDemoSites()) return [];
  return FALLBACK_SITE_CANDIDATES
    .filter((site) => siteMatches(site, q))
    .map((site) => ({ ...site, kind: 'site', label: `${site.name} · ${site.region} ${site.address}` }));
}

function useDemoSites() {
  return localStorage.getItem(STORAGE_DEMO) !== 'false';
}

function setUseDemoSites(value) {
  localStorage.setItem(STORAGE_DEMO, value ? 'true' : 'false');
}

function normalizeSite(site) {
  const siteCode = site.siteCode || site.site_code || site.code || '';
  const sceneKey = site.sceneKey || site.scene_key || site.overviewKey || site.overview_key || siteCode;
  const overviewRef = site.overviewRef || site.overview_ref || site.modelRef || site.model_ref || '';
  const keywords = Array.isArray(site.keywords)
    ? site.keywords
    : String(site.keywords || '').split(/[;|,，、]/).map((x) => x.trim()).filter(Boolean);
  return {
    siteCode,
    name: site.name || site.label || siteCode,
    region: site.region || '',
    address: site.address || '',
    lat: Number(site.lat ?? site.latitude),
    lon: Number(site.lon ?? site.lng ?? site.longitude),
    sceneKey,
    overviewRef,
    keywords,
    kind: 'site',
    label: `${site.name || site.label || siteCode} · ${site.region || ''} ${site.address || ''}`.trim(),
  };
}

function localSites() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_SITES) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeSite).filter((site) => site.siteCode && Number.isFinite(site.lat) && Number.isFinite(site.lon));
  } catch {
    return [];
  }
}

function saveLocalSites(sites) {
  localStorage.setItem(STORAGE_SITES, JSON.stringify(sites.map(normalizeSite)));
}

function catalogSites(q) {
  return localSites().filter((site) => siteMatches(site, q));
}

function currentCatalogList() {
  const local = localSites();
  if (local.length) return local;
  return useDemoSites() ? FALLBACK_SITE_CANDIDATES.map(normalizeSite) : [];
}

function parseCsv(text) {
  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const split = (line) => {
    const cells = [];
    let cur = '';
    let quoted = false;
    for (const ch of line) {
      if (ch === '"') quoted = !quoted;
      else if (ch === ',' && !quoted) { cells.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  };
  const headers = split(lines[0]).map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cells = split(line);
    const row = {};
    headers.forEach((h, i) => { row[h] = cells[i] || ''; });
    return row;
  });
}

async function importSiteCatalog(file) {
  const text = await file.text();
  const rows = /\.json$/i.test(file.name) ? JSON.parse(text) : parseCsv(text);
  const sites = (Array.isArray(rows) ? rows : rows.sites || []).map(normalizeSite)
    .filter((site) => site.siteCode && Number.isFinite(site.lat) && Number.isFinite(site.lon));
  if (!sites.length) throw new Error('未识别到有效基地。CSV/JSON 至少需要 site_code,name,address,lat,lon。');
  saveLocalSites(sites);
  setUseDemoSites(false);
  await refreshCatalogUi();
  return sites.length;
}

async function refreshCatalogUi() {
  if (catalogSummary) {
    const count = localSites().length;
    catalogSummary.textContent = count
      ? `已导入 ${count} 个真实基地；演示基地已关闭`
      : (useDemoSites() ? '当前使用演示基地目录' : '演示基地已关闭，尚未导入真实基地');
  }
  if (siteLayer) await loadSites();
}

export async function searchSiteCandidates(q) {
  const local = catalogSites(q);
  const fallback = fallbackSites(q);
  try {
    const { items = [] } = await fetch(`${apiBase()}/api/site-search?q=${encodeURIComponent(q)}`).then((r) => r.json());
    const byCode = new Map([...fallback, ...items.map(normalizeSite), ...local].map((site) => [site.siteCode, site]));
    for (const item of items) {
      const site = normalizeSite(item);
      byCode.set(site.siteCode, { ...byCode.get(site.siteCode), ...site });
    }
    return [...byCode.values()];
  } catch {
    const byCode = new Map([...fallback, ...local].map((site) => [site.siteCode, site]));
    return [...byCode.values()];
  }
}

function ensureMap() {
  if (map) {
    map.invalidateSize();
    return;
  }
  map = L.map('map-canvas', { zoomControl: true }).setView([31.298, 120.585], 5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap',
  }).addTo(map);
  siteLayer = L.layerGroup().addTo(map);
  searchLayer = L.layerGroup().addTo(map);
  loadSites();
}

async function loadSites() {
  if (!siteLayer) return;
  siteLayer.clearLayers();
  let items = localSites();
  try {
    const remote = await fetch(`${apiBase()}/api/sites/geo`).then((r) => r.json());
    const byCode = new Map(items.map((site) => [site.siteCode, site]));
    for (const site of remote.items || []) {
      const normalized = normalizeSite(site);
      byCode.set(normalized.siteCode, { ...byCode.get(normalized.siteCode), ...normalized });
    }
    items = [...byCode.values()];
  } catch {
    // keep local catalog
  }
  if (!items.length && useDemoSites()) items = FALLBACK_SITE_CANDIDATES.map(normalizeSite);

  const pts = [];
  for (const site of items) {
    const normalized = {
      ...site,
      siteCode: site.siteCode || site.site_code,
      lat: Number(site.lat),
      lon: Number(site.lon),
    };
    if (!Number.isFinite(normalized.lat) || !Number.isFinite(normalized.lon)) continue;
    const marker = L.circleMarker([normalized.lat, normalized.lon], {
      radius: 8,
      color: '#a78bfa',
      fillColor: '#a78bfa',
      fillOpacity: 0.75,
      weight: 2,
    }).addTo(siteLayer);
    marker.bindPopup(`<b>${normalized.name}</b><br>${normalized.region || ''} ${normalized.address || ''}<br><button class="map-enter">进入该基地鸟瞰图</button>`);
    marker.on('popupopen', (e) => {
      const button = e.popup.getElement().querySelector('.map-enter');
      if (button) button.onclick = () => enterSite(normalized);
    });
    pts.push([normalized.lat, normalized.lon]);
  }
  if (pts.length && map) map.fitBounds(pts, { padding: [40, 40], maxZoom: 11 });
}

function setPendingSite(site) {
  pendingSite = site || null;
  if (confirmBtn) {
    confirmBtn.hidden = !pendingSite;
    confirmBtn.textContent = pendingSite ? `确定进入：${pendingSite.name || '该基地'}` : '确定进入鸟瞰图';
  }
  if (backListBtn) backListBtn.hidden = !pendingSite;
}

function enterSite(site = pendingSite) {
  if (!site) return;
  modal.hidden = true;
  setPendingSite(null);
  enterCb && enterCb(site);
}

function showMapAt(lat, lon, label, site = null) {
  modal.hidden = false;
  setPendingSite(site);
  setTimeout(() => {
    ensureMap();
    searchLayer.clearLayers();
    const marker = L.circleMarker([lat, lon], {
      radius: 9,
      color: '#4ade80',
      fillColor: '#4ade80',
      fillOpacity: 0.85,
      weight: 2,
    }).addTo(searchLayer);
    marker.bindPopup(label || site?.name || '定位结果').openPopup();
    map.setView([lat, lon], site ? 13 : 14);
  }, 70);
}

export function openMapAt(lat, lon, label, { site = null } = {}) {
  showMapAt(Number(lat), Number(lon), label, site);
}

function renderMapResults(items) {
  if (!mapResults) return;
  if (!items.length) {
    mapResults.innerHTML = '<div class="sb-empty">没有候选。可导入真实基地目录，或恢复演示数据。</div>';
    return;
  }
  mapResults.innerHTML = items
    .map((item, i) => `<div class="sb-item" data-i="${i}"><b>${item.name || item.label}</b><span>${item.region || item.kind || '地图'}</span></div>`)
    .join('');
  [...mapResults.children].forEach((el, i) => {
    el.onclick = () => selectMapCandidate(items[i]);
  });
}

function returnToCatalogList() {
  setPendingSite(null);
  if (mapSearchInput) mapSearchInput.value = '';
  renderMapResults(currentCatalogList());
}

async function runMapSearch({ autoSelect = false } = {}) {
  const term = mapSearchInput?.value.trim();
  if (!term) {
    renderMapResults([]);
    return [];
  }

  const siteItems = await searchSiteCandidates(term);
  if (siteItems.length) {
    renderMapResults(siteItems);
    if (autoSelect) selectMapCandidate(siteItems[0]);
    return siteItems;
  }

  try {
    const { items = [] } = await fetch(`${apiBase()}/api/geocode?q=${encodeURIComponent(term)}`).then((r) => r.json());
    const mapped = items.map((item) => ({ ...item, kind: '地图定位' }));
    renderMapResults(mapped);
    if (autoSelect && mapped[0]) selectMapCandidate(mapped[0]);
    return mapped;
  } catch {
    renderMapResults([]);
    return [];
  }
}

function selectMapCandidate(item) {
  if (!item) return;
  const lat = Number(item.lat);
  const lon = Number(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  mapSearchInput.value = item.name || item.label || '';
  mapResults.innerHTML = '';
  const site = item.siteCode || item.site_code ? item : null;
  showMapAt(lat, lon, `<b>${item.name || item.label}</b><br>${item.address || ''}`, site);
}

export function initMap({ onEnterBase } = {}) {
  modal = document.getElementById('map-modal');
  const openBtn = document.getElementById('open-map');
  if (!modal || !openBtn) return;

  enterCb = onEnterBase;
  confirmBtn = modal.querySelector('#map-confirm');
  backListBtn = modal.querySelector('#map-back-list');
  mapSearchInput = modal.querySelector('#map-search');
  mapResults = modal.querySelector('#map-results');
  const searchBtn = modal.querySelector('#map-search-btn');
  const importInput = modal.querySelector('#site-catalog-import');
  const clearDemoBtn = modal.querySelector('#site-catalog-clear-demo');
  const clearCatalogBtn = modal.querySelector('#site-catalog-clear-local');
  const restoreDemoBtn = modal.querySelector('#site-catalog-restore-demo');
  catalogSummary = modal.querySelector('#site-catalog-summary');

  setPendingSite(null);
  modal.querySelector('#map-close').onclick = () => { modal.hidden = true; setPendingSite(null); };
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      modal.hidden = true;
      setPendingSite(null);
    }
  });
  if (confirmBtn) confirmBtn.onclick = () => enterSite();
  if (backListBtn) backListBtn.onclick = () => returnToCatalogList();
  openBtn.onclick = () => {
    setPendingSite(null);
    modal.hidden = false;
    setTimeout(ensureMap, 60);
    renderMapResults(currentCatalogList());
  };

  if (searchBtn) searchBtn.onclick = () => runMapSearch();
  if (importInput) {
    importInput.onchange = async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        const count = await importSiteCatalog(file);
        renderMapResults(currentCatalogList());
        if (catalogSummary) catalogSummary.textContent = `已导入 ${count} 个真实基地；演示基地已关闭`;
      } catch (err) {
        if (catalogSummary) catalogSummary.textContent = err.message;
      } finally {
        importInput.value = '';
      }
    };
  }
  if (clearDemoBtn) clearDemoBtn.onclick = async () => { setUseDemoSites(false); await refreshCatalogUi(); renderMapResults(currentCatalogList()); };
  if (clearCatalogBtn) clearCatalogBtn.onclick = async () => { saveLocalSites([]); await refreshCatalogUi(); renderMapResults([]); };
  if (restoreDemoBtn) restoreDemoBtn.onclick = async () => { setUseDemoSites(true); await refreshCatalogUi(); renderMapResults(currentCatalogList()); };
  refreshCatalogUi();
  mapSearchInput?.addEventListener('input', () => {
    clearTimeout(mapSearchInput._searchTimer);
    mapSearchInput._searchTimer = setTimeout(runMapSearch, 180);
  });
  mapSearchInput?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = mapResults?.querySelector('.sb-item');
    if (first) first.click();
    else runMapSearch({ autoSelect: true });
  });
}
