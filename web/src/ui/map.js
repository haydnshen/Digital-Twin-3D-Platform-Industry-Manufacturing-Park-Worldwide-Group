import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// 园区地图定位 (Leaflet + OpenStreetMap 瓦片, 全免费无 key)。
// - 展示各基地经纬度标记 (后端 /api/sites/geo)
// - 地址/地名搜索 → 后端 /api/geocode (Nominatim 代理) → 地图定位
// - 点击基地 → 进入该基地三维鸟瞰图 (onEnterBase 回调)
// 用 circleMarker 避免 Leaflet 默认图标在打包器下的图片路径问题。

const apiBase = () => (location.port === '5174' ? `${location.protocol}//${location.hostname}:3000` : '');

let map = null, siteLayer = null, searchLayer = null;

export function initMap({ onEnterBase } = {}) {
  const modal = document.getElementById('map-modal');
  const openBtn = document.getElementById('open-map');
  if (!modal || !openBtn) return;
  modal.querySelector('#map-close').onclick = () => { modal.hidden = true; };
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
  const mInput = modal.querySelector('#map-search');
  const mRes = modal.querySelector('#map-results');

  function ensureMap() {
    if (map) { map.invalidateSize(); return; }
    map = L.map('map-canvas', { zoomControl: true }).setView([31.298, 120.585], 5);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    siteLayer = L.layerGroup().addTo(map);
    searchLayer = L.layerGroup().addTo(map);
    loadSites();
  }

  async function loadSites() {
    siteLayer.clearLayers();
    try {
      const { items = [] } = await fetch(`${apiBase()}/api/sites/geo`).then((r) => r.json());
      const pts = [];
      for (const s of items) {
        const mk = L.circleMarker([s.lat, s.lon], { radius: 8, color: '#a78bfa', fillColor: '#a78bfa', fillOpacity: 0.75, weight: 2 }).addTo(siteLayer);
        mk.bindPopup(`<b>${s.name}</b><br>${s.region || ''} ${s.address || ''}<br><button class="map-enter">进入该基地鸟瞰图</button>`);
        mk.on('popupopen', (e) => { const b = e.popup.getElement().querySelector('.map-enter'); if (b) b.onclick = () => { modal.hidden = true; onEnterBase && onEnterBase(s); }; });
        pts.push([s.lat, s.lon]);
      }
      if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 11 });
    } catch { /* ignore */ }
  }

  openBtn.onclick = () => { modal.hidden = false; setTimeout(ensureMap, 60); };

  let t;
  mInput.addEventListener('input', () => {
    clearTimeout(t);
    const term = mInput.value.trim();
    if (!term) { mRes.innerHTML = ''; return; }
    t = setTimeout(async () => {
      const { items = [] } = await fetch(`${apiBase()}/api/geocode?q=${encodeURIComponent(term)}`).then((r) => r.json()).catch(() => ({ items: [] }));
      mRes.innerHTML = items.map((it, i) => `<div class="sb-item" data-i="${i}"><b>${it.name}</b></div>`).join('');
      [...mRes.children].forEach((el, i) => {
        el.onclick = () => {
          const it = items[i]; mRes.innerHTML = ''; mInput.value = it.name; ensureMap();
          searchLayer.clearLayers();
          L.circleMarker([it.lat, it.lon], { radius: 9, color: '#4ade80', fillColor: '#4ade80', fillOpacity: 0.85 }).addTo(searchLayer).bindPopup(it.name).openPopup();
          map.setView([it.lat, it.lon], 13);
        };
      });
    }, 350);
  });
}
