// 园区地图(Leaflet + OpenStreetMap)，首次打开时才加载本模块与 leaflet。
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { SITES } from '../model/plant-model.mjs';
import { SITE_ASSETS } from '../data/sites.js';
import { openModal } from './modal.js';

export function openSiteMap({ current, onEnter }) {
  let map = null;
  const modal = openModal({
    title: '园区地图',
    wide: true,
    className: 'map-card',
    html: `<div class="map-sites">${SITES.map((s) => `<button type="button" data-enter="${s.code}">${s.code === current ? '返回' : '进入'}${s.short}</button>`).join('')}</div><div class="map-canvas"></div>`,
    onClose: () => map?.remove(),
  });
  modal.body.addEventListener('click', (e) => {
    const b = e.target.closest('[data-enter]');
    if (!b) return;
    modal.close();
    onEnter(b.dataset.enter);
  });
  const here = SITE_ASSETS[current];
  map = L.map(modal.body.querySelector('.map-canvas')).setView([here.lat, here.lon], 11);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  for (const site of SITES) {
    const a = SITE_ASSETS[site.code];
    L.circleMarker([a.lat, a.lon], { radius: 10, color: '#22d3ee', fillColor: '#22d3ee', fillOpacity: 0.8 })
      .addTo(map)
      .bindTooltip(site.name, { permanent: true, direction: 'top' })
      .on('click', () => { modal.close(); onEnter(site.code); });
  }
}
