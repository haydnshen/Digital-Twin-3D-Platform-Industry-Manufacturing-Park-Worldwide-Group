// 专题图层：从能源站房到 5 个车间的流向管线 + 图例 + 站房弹窗。
import * as THREE from 'three/webgpu';
import { attribute, float, fract, mix, step, time, uniform } from 'three/tsl';
import { series } from '../model/plant-model.mjs';
import { hrefOf } from '../model/page-manifest.mjs';
import { STATION_ASSETS, TOPIC_LAYER_DEFS } from '../data/topic-layer-data.js';
import { sparkSvg } from './spark.js';
import { openModal } from './modal.js';

const ORDER = ['ELECTRICAL', 'THERMAL', 'ENERGY'];

function ribbon(points, width, material, y) {
  const pos = []; const len = [];
  let travelled = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const [x1, z1] = points[i];
    const [x2, z2] = points[i + 1];
    const d = Math.hypot(x2 - x1, z2 - z1);
    if (d < 1) continue;
    const nx = (-(z2 - z1) / d) * width * 0.5; const nz = ((x2 - x1) / d) * width * 0.5;
    const a = travelled; const b = travelled + d;
    pos.push(x1 + nx, y, z1 + nz, x1 - nx, y, z1 - nz, x2 + nx, y, z2 + nz, x1 - nx, y, z1 - nz, x2 - nx, y, z2 - nz, x2 + nx, y, z2 + nz);
    len.push(a, a, b, a, b, b);
    travelled = b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aLen', new THREE.Float32BufferAttribute(len, 1));
  return new THREE.Mesh(geo, material);
}

export function createTopicLayers({ campus, legend, site, embed, onChange }) {
  const active = new Map(); // code -> THREE.Group
  let snapshot = null;

  // 三个站房：车间之外、取景中心附近的较大建筑，彼此拉开距离
  const stations = [];
  const candidates = campus.meta
    .filter((m) => !campus.isWorkshopBuilding(m))
    .sort((a, b) => b.area - a.area);
  const center = campus.box.getCenter(new THREE.Vector3());
  const span = campus.box.getSize(new THREE.Vector3()).length() / 2;
  for (const m of candidates) {
    if (Math.hypot(m.x - center.x, m.z - center.z) > span * 0.8) continue;
    if ([...stations, ...campus.workshops.map((w) => w.meta)].some((o) => Math.hypot(o.x - m.x, o.z - m.z) < span * 0.22)) continue;
    stations.push(m);
    if (stations.length === ORDER.length) break;
  }
  while (stations.length < ORDER.length) stations.push(candidates[stations.length]);
  const stationOf = Object.fromEntries(ORDER.map((code, i) => [code, stations[i]]));

  function build(code) {
    const def = TOPIC_LAYER_DEFS[code];
    const k = ORDER.indexOf(code);
    const source = stationOf[code];
    const group = new THREE.Group();
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
    const tint = uniform(new THREE.Color(def.color));
    const dash = step(0.5, fract(attribute('aLen', 'float').sub(time.mul(70)).div(90)));
    material.colorNode = mix(tint.mul(0.7), tint.mul(1.3), dash);
    material.opacityNode = mix(float(0.35), float(0.95), dash);
    const shift = (k - 1) * 14;
    campus.workshops.forEach((w) => {
      const mid = [w.meta.x + shift, source.z + shift];
      const line = ribbon([[source.x + shift, source.z + shift], mid, [w.meta.x + shift, w.meta.z]], 10, material, 4 + k);
      line.renderOrder = 3;
      group.add(line);
    });
    const node = new THREE.Mesh(new THREE.CylinderGeometry(26, 26, 6, 6), new THREE.MeshBasicNodeMaterial({ color: def.color, transparent: true, opacity: 0.9 }));
    node.position.set(source.x, source.height * 2.2 + 4, source.z);
    group.add(node);
    return group;
  }

  function renderLegend() {
    legend.hidden = !active.size;
    if (!snapshot || !active.size) { legend.innerHTML = ''; return; }
    legend.innerHTML = [...active.keys()].map((code) => {
      const def = TOPIC_LAYER_DEFS[code];
      return `<section style="--c:#${def.color.toString(16).padStart(6, '0')}">
        <header><b>${def.title}</b><button type="button" data-station="${code}">${def.station} ›</button></header>
        <dl>${def.metrics(snapshot).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
      </section>`;
    }).join('');
  }

  async function openStation(code) {
    const def = TOPIC_LAYER_DEFS[code];
    const previews = [];
    const modal = openModal({
      title: def.station,
      wide: true,
      html: `<div class="station-models" hidden></div>
        <dl class="station-kpis">${def.metrics(snapshot).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
        <div class="station-rows">${def.rows(snapshot).map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>
        <div class="trend"><span>${def.trend[0]} · 近 24 小时</span>${sparkSvg(series(site, snapshot.t, 24 * 3600_000, 72, def.trend[1]).map((p) => p.v), `#${def.color.toString(16).padStart(6, '0')}`)}</div>
        <a class="open-page" href="./index.html${hrefOf(`${site.slug}/${def.page}`)}"${embed ? ' target="_top"' : ''}>打开数据页</a>`,
      onClose: () => previews.forEach((p) => p.dispose()),
    });
    // 站房三维模型 (访客可见)：后端确认文件存在才加载；没有模型或加载失败就只显示数据
    const host = modal.body.querySelector('.station-models');
    await Promise.all((STATION_ASSETS[site.code]?.[code] || []).map(async ([assetCode, name]) => {
      try {
        const { fetchStationDetail } = await import('../data/data-client.js');
        const { model } = await fetchStationDetail(assetCode);
        if (!model?.available || !modal.el.isConnected) return;
        const { createStationModelPreview } = await import('./station-model-preview.js');
        if (!modal.el.isConnected) return;
        const figure = document.createElement('figure');
        figure.innerHTML = '<div class="station-model"></div><figcaption></figcaption>';
        figure.querySelector('figcaption').textContent = `${name} · 三维模型（运行读数为模拟数据）`;
        host.append(figure);
        host.hidden = false;
        const preview = createStationModelPreview(figure.firstChild);
        previews.push(preview);
        if (await preview.show(model.ref)) return;
        figure.remove();
        host.hidden = !host.children.length;
      } catch {
        /* 模型预览是可选项 */
      }
    }));
  }

  legend.addEventListener('click', (e) => {
    const b = e.target.closest('[data-station]');
    if (b) openStation(b.dataset.station);
  });

  return {
    group: campus.group,
    get active() { return active.size > 0; },
    toggle(code) {
      if (active.has(code)) {
        const g = active.get(code);
        campus.group.remove(g);
        g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
        active.delete(code);
      } else {
        const g = build(code);
        campus.group.add(g);
        active.set(code, g);
      }
      renderLegend();
      onChange();
      return active.has(code);
    },
    update(snap) { snapshot = snap; renderLegend(); },
    openStation,
    labels() {
      return [...active.keys()].map((code) => {
        const m = stationOf[code];
        return { id: `station:${code}`, anchor: new THREE.Vector3(m.x, m.height * 2.2 + 10, m.z), priority: 5, cls: 'station', html: `<b>${TOPIC_LAYER_DEFS[code].station}</b>` };
      });
    },
  };
}
