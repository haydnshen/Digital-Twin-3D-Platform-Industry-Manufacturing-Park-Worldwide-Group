import * as THREE from 'three';
import { FactoryCoreSchema, TYPE_COLOR } from '../data/schema.js';
import { fetchEnergySummary, fetchStationDetail, fetchStationHistory, fetchTopicLayer } from '../data/data-client.js';
import { STATION_PANEL_DEFS, TOPIC_LAYER_DEFS, buildPlaceholderNetwork, inferDeviceSystems } from '../data/topic-layer-data.js';
import { buildEnergyDashboard, energyDashboardHtml } from '../data/energy-dashboard.js';
import { createStationModelPreview } from './station-model-preview.js';

export function createTopicLayerController({ scene, getEnv, getBbox, getSite, getOverview, alarmBody, energyDock, onFocusAsset }) {
  const active = new Set();
  const remoteLayers = new Map();
  const energySummaries = new Map();
  let energyRefreshTimer = null;
  let stationDetail = null;
  let stationTab = 'params';
  let stationCode = null;
  const stationPreview = createStationModelPreview();
  const overlay = new THREE.Group();
  overlay.name = 'topic-layer-overlay';
  scene.add(overlay);

  function setLayer(systemCode, enabled) {
    if (enabled) active.add(systemCode);
    else active.delete(systemCode);
    apply();
    if (enabled) refreshRemoteLayer(systemCode);
    if (systemCode === 'ENERGY') syncEnergyRefresh();
  }

  function rebuild() {
    clearOverlay();
    apply();
  }

  function update(timeMs) {
    overlay.children.forEach((child) => {
      if (child.userData.flowSpeed) child.material.dashOffset = -(timeMs * child.userData.flowSpeed) % 1;
    });
  }

  function getPickTargets() {
    return overlay.children.filter((child) => child.isLine || child.userData?.kind === 'safety-zone');
  }

  function selectSegment(line) {
    overlay.children.forEach((child) => {
      if (!child.material) return;
      child.material.opacity = line ? (child === line ? 1 : 0.28) : 0.95;
      child.material.dashSize = line && child === line ? 11 : 8;
      child.material.gapSize = line && child === line ? 3 : 5;
      child.material.needsUpdate = true;
    });
  }

  function apply() {
    const env = getEnv();
    applyDeviceColors(env?.batched);
    applyBuildingContext(env?.buildings || []);
    clearOverlay();
    [...active].forEach((code) => { addNetwork(code); addSafetyOverlay(code); });
    renderSummary();
    renderEnergyDock();
  }

  function applyDeviceColors(batched) {
    if (!batched) return;
    const color = new THREE.Color();
    FactoryCoreSchema.instanceMap.forEach((meta, instanceId) => {
      const systems = inferDeviceSystems(meta, instanceId);
      const hit = active.size > 0 ? [...active].find((code) => systems.includes(code)) : null;
      color.setHex(hit ? TOPIC_LAYER_DEFS[hit].color : (TYPE_COLOR[meta.type] || 0xc7d6d8));
      batched.setColorAt(instanceId, color);
    });
    if (batched.instanceColor) batched.instanceColor.needsUpdate = true;
    if (batched.material) {
      batched.material.transparent = active.size > 0;
      batched.material.opacity = active.size > 0 ? 0.92 : 1;
    }
  }

  function applyBuildingContext(buildings) {
    buildings.forEach((mesh) => {
      if (!mesh.userData.topicOrig) mesh.userData.topicOrig = { wireframe: mesh.material.wireframe, opacity: mesh.material.opacity };
      mesh.material.wireframe = active.size > 0;
      mesh.material.transparent = active.size > 0 || mesh.userData.topicOrig.opacity < 1;
      mesh.material.opacity = active.size > 0 ? 0.18 : mesh.userData.topicOrig.opacity;
    });
  }

  function addNetwork(systemCode) {
    if (systemCode === 'ENERGY' || systemCode === 'SAFETY') return;
    const def = TOPIC_LAYER_DEFS[systemCode];
    const material = new THREE.LineDashedMaterial({ color: def.color, dashSize: 8, gapSize: 5, transparent: true, opacity: 0.95 });
    const remoteSegments = remoteLayers.get(systemCode)?.networkSegments || [];
    const routes = remoteSegments.length
      ? buildSemanticRoutes(remoteSegments, getBbox())
      : buildPlaceholderNetwork(systemCode, getBbox()).map(([a, b], index) => ({ a, b, segment: { segmentCode: `${systemCode}-SEG-${index + 1}` } }));
    routes.forEach(({ a, b, points, segment }, index) => {
      const routePoints = points?.length ? points : [a, b];
      const geo = new THREE.BufferGeometry().setFromPoints(routePoints.map((p) => new THREE.Vector3(...p)));
      const line = new THREE.Line(geo, material.clone());
      line.computeLineDistances();
      line.userData = {
        semanticAssetCode: segment.segmentCode || segment.assetCode || `${systemCode}-SEG-${index + 1}`,
        topicSegment: segment,
        flowSpeed: systemCode === 'ENERGY' ? 0 : 0.002,
      };
      overlay.add(line);
    });
  }

  function addSafetyOverlay(systemCode) {
    if (systemCode !== 'SAFETY') return;
    const def = TOPIC_LAYER_DEFS[systemCode];
    const remote = remoteLayers.get(systemCode) || {};
    const assets = remote.semanticAssets || [];
    const bbox = getBbox();
    const sizeX = (bbox?.max.x - bbox?.min.x) || 200;
    const sizeZ = (bbox?.max.z - bbox?.min.z) || 200;
    const centerX = ((bbox?.max.x + bbox?.min.x) / 2) || 0;
    const centerZ = ((bbox?.max.z + bbox?.min.z) / 2) || 0;
    assets.forEach((asset, index) => {
      const loc = asset.location || asset.properties?.location || {};
      let x = loc.x, z = loc.z;
      if (!Number.isFinite(x) || !Number.isFinite(z)) {
        const angle = (index / Math.max(1, assets.length)) * Math.PI * 2;
        x = centerX + Math.cos(angle) * sizeX * 0.35;
        z = centerZ + Math.sin(angle) * sizeZ * 0.35;
      }
      const geometry = new THREE.RingGeometry(8, 12, 32);
      const material = new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.7, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(geometry, material);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, 2.5, z);
      ring.userData = { semanticAssetCode: asset.assetCode, topicSegment: asset, kind: 'safety-zone' };
      overlay.add(ring);
    });
    // 疏散路径占位线
    const pathMat = new THREE.LineDashedMaterial({ color: def.color, dashSize: 4, gapSize: 4, transparent: true, opacity: 0.8 });
    const pathGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(centerX - sizeX * 0.4, 1.2, centerZ + sizeZ * 0.4),
      new THREE.Vector3(centerX, 1.2, centerZ),
      new THREE.Vector3(centerX + sizeX * 0.4, 1.2, centerZ - sizeZ * 0.4),
    ]);
    const pathLine = new THREE.Line(pathGeo, pathMat);
    pathLine.computeLineDistances();
    pathLine.userData = { semanticAssetCode: 'SAFETY-EVAC', topicSegment: { assetCode: 'SAFETY-EVAC', name: '应急疏散路径' }, kind: 'safety-evac' };
    overlay.add(pathLine);
  }

  function renderSummary() {
    if (active.size === 0) {
      getOverview()?.setActiveSite(getSite());
    }
  }

  function renderEnergyDock() {
    if (!energyDock) return;
    if (active.size === 0) {
      energyDock.hidden = true;
      energyDock.innerHTML = '';
      return;
    }
    const site = getSite?.();
    const siteCode = site?.siteCode || site?.site_code || 'default';
    const panels = [...active].map((code) => {
      const def = remoteLayers.get(code) || TOPIC_LAYER_DEFS[code];
      if (code === 'ENERGY') return energyDashboardHtml(buildEnergyDashboard(def, site, energySummaries.get(siteCode)));
      if (code === 'SAFETY') return safetyDockPanelHtml(def, remoteLayers.get(code));
      return topicDockPanelHtml(code, def);
    }).join('');
    energyDock.hidden = false;
    energyDock.innerHTML = `<div class="topic-dock-board">${panels}</div>`;
    energyDock.querySelectorAll('[data-station-kind]').forEach((btn) => {
      btn.onclick = () => openStationModal(btn.dataset.stationName, btn.dataset.stationKind, btn.dataset.stationCode);
    });
    energyDock.querySelectorAll('[data-energy-pop]').forEach((el) => {
      el.onclick = () => openEnergyDetail(el.dataset.energyPop, el);
    });
  }

  function safetyDockPanelHtml(def, remote = {}) {
    const assets = remote.semanticAssets || [];
    const fences = assets.filter((a) => a.role === 'fence' || a.semanticRole === 'fence').length;
    const confined = assets.filter((a) => a.role === 'confined_space' || a.semanticRole === 'confined_space').length;
    const metrics = def.metrics || [];
    return `
      <div class="topic-dock-panel safety">
        <div class="topic-dock-head"><b>${def.title}</b><span>${fences} 围栏 · ${confined} 受限空间</span></div>
        <div class="topic-dock-kpis">
          ${metrics.slice(0, 4).map((m) => `<div><span>${m}</span><b>安全</b></div>`).join('')}
        </div>
        <div class="topic-dock-chart"><strong>应急疏散路径</strong>${miniLine([12, 18, 24, 30, 28, 36, 42, 38])}</div>
        <div class="topic-dock-assets">
          <p><span>电子围栏</span><b>${fences}</b><i>个</i></p>
          <p><span>受限空间</span><b>${confined}</b><i>个</i></p>
          <p><span>运行状态</span><b>正常</b><i>实时</i></p>
        </div>
        <div class="topic-dock-links">${(def.stationLinks || []).map((s) => `<button type="button" data-station-code="${s.code || ''}" data-station-kind="${s.kind}" data-station-name="${s.name}">${s.name}</button>`).join('')}</div>
      </div>`;
  }

  function topicDockPanelHtml(code, def) {
    const color = code === 'THERMAL' ? 'thermal' : (code === 'SAFETY' ? 'safety' : 'electrical');
    const metrics = def.metrics || [];
    const childLinks = code === 'THERMAL'
      ? ['子站1', '子站2', '子站3'].map((name, index) => ({ code: `HEAT-SUB-${index + 1}`, name, kind: 'thermal-station' }))
      : ['配电间1', '配电间2', '配电间3'].map((name, index) => ({ code: `POWER-ROOM-${index + 1}`, name, kind: 'substation' }));
    const stationLinks = [...(def.stationLinks || []), ...childLinks]
      .map((s) => `<button type="button" data-station-code="${s.code || ''}" data-station-kind="${s.kind}" data-station-name="${s.name}">${s.name}</button>`)
      .join('');
    const load = code === 'THERMAL' ? [62, 68, 72, 81, 78, 74, 69, 66, 71, 76, 82, 85] : [48, 55, 64, 70, 76, 83, 79, 88, 84, 91, 86, 94];
    const segments = remoteLayers.get(code)?.networkSegments || [];
    const count = segments.length || (code === 'THERMAL' ? 8 : 6);
    return `
      <div class="topic-dock-panel ${color}">
        <div class="topic-dock-head"><b>${def.title}</b><span>${count} 段资产语义管线</span></div>
        <div class="topic-dock-kpis">
          ${metrics.slice(0, 4).map((m) => `<div><span>${m}</span><b>${code === 'THERMAL' ? '热网' : '电力'}</b></div>`).join('')}
        </div>
        <div class="topic-dock-chart" data-energy-pop="${def.title}趋势曲线">
          <strong>${code === 'THERMAL' ? '供回水/热量趋势' : '负荷/电流趋势'}</strong>
          ${miniLine(load)}
        </div>
        <div class="topic-dock-assets">
          <p><span>主干分段</span><b>${count}</b><i>段</i></p>
          <p><span>运行状态</span><b>${code === 'THERMAL' ? '供热正常' : '带电正常'}</b><i>状态</i></p>
          <p><span>流向动画</span><b>已开启</b><i>实时</i></p>
        </div>
        <div class="topic-dock-links">${stationLinks}</div>
      </div>`;
  }

  function miniLine(values) {
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const points = values.map((v, i) => `${((i / Math.max(1, values.length - 1)) * 240).toFixed(1)},${(64 - ((v - min) / span) * 52 - 6).toFixed(1)}`).join(' ');
    return `<svg class="energy-load" viewBox="0 0 240 72" preserveAspectRatio="none"><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="2.4"/><polyline points="${points} 240,72 0,72" fill="currentColor" opacity=".08"/></svg>`;
  }

  function openEnergyDetail(title, sourceEl) {
    const modal = document.getElementById('energy-detail-modal');
    const titleEl = document.getElementById('energy-detail-title');
    const body = document.getElementById('energy-detail-body');
    if (!modal || !titleEl || !body) return;
    titleEl.textContent = title || '能源详情';
    body.innerHTML = sourceEl.outerHTML;
    modal.hidden = false;
  }

  function summaryHtml(code) {
    const def = remoteLayers.get(code) || TOPIC_LAYER_DEFS[code];
    const links = def.stationLinks.map((s) => `<button class="topic-link" data-station-code="${s.code || ''}" data-station-kind="${s.kind}" data-station-name="${s.name}">${s.name}</button>`).join('');
    const counts = def.summary
      ? `<div class="topic-counts"><i>资产 ${def.summary.assetCount || 0}</i><i>站房 ${def.summary.stationCount || 0}</i><i>分段 ${def.summary.segmentCount || 0}</i></div>`
      : '';
    return `<div class="topic-summary"><b>${def.title}</b><span>${def.metrics.join(' · ')}</span>${counts}<div class="topic-links">${links}</div></div>`;
  }

  async function refreshRemoteLayer(systemCode) {
    try {
      const site = getSite?.();
      const data = await fetchTopicLayer(systemCode, site?.siteCode || site?.site_code);
      remoteLayers.set(systemCode, data);
      if (systemCode === 'ENERGY') {
        const siteCode = site?.siteCode || site?.site_code || 'default';
        energySummaries.set(siteCode, await fetchEnergySummary(site?.siteCode || site?.site_code));
      }
      if (active.has(systemCode)) apply();
    } catch {
      // Optional backend API: keep local demo data as a stable fallback.
    }
  }

  function syncEnergyRefresh() {
    clearInterval(energyRefreshTimer);
    energyRefreshTimer = null;
    if (active.has('ENERGY')) {
      energyRefreshTimer = setInterval(() => refreshRemoteLayer('ENERGY'), 180000);
    }
  }

  function openStationModal(name, kind, code) {
    const modal = document.getElementById('station-modal');
    const def = STATION_PANEL_DEFS[kind] || STATION_PANEL_DEFS.substation;
    if (!modal) return;
    document.getElementById('station-title').textContent = name;
    document.getElementById('station-subtitle').textContent = def.title;
    document.getElementById('station-model-hint').textContent = def.modelHint;
    const room = document.querySelector('.station-room');
    if (room) room.className = `station-room ${kind || 'substation'}`;
    stationPreview.showFallback();
    document.getElementById('station-kpis').innerHTML = def.metrics.map((m) => `<span>${m}</span>`).join('');
    document.getElementById('station-rows').innerHTML = def.rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    stationDetail = null;
    stationTab = 'params';
    stationCode = code || null;
    bindStationTabs();
    renderStationTab(fallbackStationDetail(def));
    modal.hidden = false;
    if (code) refreshStationModal(code, def);
  }
  // 暴露给平台卡片（stationLink 站房入口）调用：打开站房详情
  window.__openStationModal = openStationModal;

  async function refreshStationModal(code, fallbackDef) {
    try {
      document.getElementById('station-model-hint').textContent = '正在读取站房资产与实时指标...';
      const detail = await fetchStationDetail(code);
      const asset = detail.asset || {};
      document.getElementById('station-title').textContent = asset.name || code;
      document.getElementById('station-subtitle').textContent = `${asset.asset_type || fallbackDef.title} · ${asset.site_code || ''}`;
      document.getElementById('station-model-hint').textContent = asset.model_ref
        ? `模型引用: ${asset.model_ref}`
        : '未绑定真实站房模型，当前显示占位模型';
      if (asset.model_ref) stationPreview.show(asset.model_ref);
      else stationPreview.showFallback();
      const metrics = detail.metrics?.length
        ? detail.metrics.map((m) => `${m.name || m.metricName} ${formatMetric(m.value, m.unit)}`)
        : fallbackDef.metrics;
      document.getElementById('station-kpis').innerHTML = metrics.slice(0, 6).map((m) => `<span>${m}</span>`).join('');
      const rows = [
        ['资产编码', asset.asset_code || code],
        ['位置', asset.location || '--'],
        ['子设备', `${detail.summary?.childCount || 0} 个`],
        ['测点', `${detail.summary?.pointCount || 0} 个`],
        ['实时指标', `${detail.summary?.liveMetricCount || 0} 项`],
        ['未关闭告警', `${detail.summary?.openAlarmCount || 0} 条`],
      ];
      document.getElementById('station-rows').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
      stationDetail = detail;
      renderStationTab(detail);
      refreshStationHistory(code, detail);
    } catch {
      document.getElementById('station-model-hint').textContent = fallbackDef.modelHint;
    }
  }

  async function refreshStationHistory(code, detail) {
    try {
      const names = (detail.metrics || []).map((m) => m.metricName).filter(Boolean);
      const history = await fetchStationHistory(code, names);
      if (stationCode !== code || !stationDetail) return;
      stationDetail = { ...stationDetail, historySeries: history.series || [] };
      if (stationTab === 'trend') renderStationTab(stationDetail);
    } catch {
      // History is optional in this phase; latest-value snapshot remains visible.
    }
  }

  function bindStationTabs() {
    document.querySelectorAll('[data-station-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.stationTab === stationTab);
      btn.onclick = () => {
        stationTab = btn.dataset.stationTab;
        document.querySelectorAll('[data-station-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        renderStationTab(stationDetail);
      };
    });
  }

  function renderStationTab(detail) {
    const body = document.getElementById('station-tab-body');
    if (!body) return;
    if (!detail) { body.innerHTML = '<div class="station-empty">正在等待站房数据...</div>'; return; }
    if (stationTab === 'trend') { body.innerHTML = stationTrendHtml(detail); return; }
    if (stationTab === 'alarms') { body.innerHTML = stationAlarmsHtml(detail); return; }
    if (stationTab === 'children') {
      body.innerHTML = stationChildrenHtml(detail);
      body.querySelectorAll('[data-focus-asset]').forEach((btn) => {
        btn.onclick = () => onFocusAsset?.(btn.dataset.focusAsset);
      });
      return;
    }
    body.innerHTML = stationParamsHtml(detail);
  }

  function clearOverlay() {
    overlay.children.splice(0).forEach((child) => {
      child.geometry?.dispose();
      child.material?.dispose();
    });
  }

  return { setLayer, rebuild, update, getPickTargets, selectSegment };
}

function dimColor(type) {
  const base = TYPE_COLOR[type] || 0x64717a;
  return new THREE.Color(base).multiplyScalar(0.22).getHex();
}

function buildSemanticRoutes(segments, bbox) {
  const min = bbox?.min || { x: -70, z: -45 };
  const max = bbox?.max || { x: 70, z: 45 };
  const y = 1.2;
  const startX = min.x - 12;
  const endX = max.x + 12;
  const spanZ = Math.max(1, max.z - min.z);
  return segments.map((segment, index) => {
    const points = parseRoutePoints(segment);
    if (points.length >= 2) return { points, segment };
    const t = (index + 1) / (segments.length + 1);
    const z = min.z + spanZ * t;
    return {
      a: [startX, y, z],
      b: [endX, y, z + (index % 2 === 0 ? 6 : -6)],
      segment,
    };
  });
}

function parseRoutePoints(segment = {}) {
  const raw = segment.properties?.route_points || segment.properties?.routePoints || segment.properties?.points;
  if (!raw) return [];
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = raw.split(';').map((part) => part.split(',').map((n) => Number(n.trim())));
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((p) => Array.isArray(p) ? p : [p.x, p.y ?? 1.2, p.z])
    .filter((p) => p.length >= 3 && p.every((n) => Number.isFinite(Number(n))))
    .map((p) => [Number(p[0]), Number(p[1]), Number(p[2])]);
}

function formatMetric(value, unit = '') {
  if (value == null || Number.isNaN(Number(value))) return `--${unit ? ` ${unit}` : ''}`;
  const n = Number(value);
  return `${Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2)}${unit ? ` ${unit}` : ''}`;
}

function fallbackStationDetail(def) {
  return {
    metrics: def.rows.map(([name, value], index) => ({
      name,
      metricName: `fallback_${index}`,
      value,
      unit: '',
      quality: 'DEMO',
    })),
    latest: [],
    openAlarms: [],
    summary: { openAlarmCount: 0 },
  };
}

function stationParamsHtml(detail) {
  const rows = (detail.metrics || []).slice(0, 12);
  if (!rows.length) return '<div class="station-empty">暂无测点参数。导入 points 后会显示实时参数。</div>';
  return rows.map((m) => `<div class="station-tab-row"><span>${m.name || m.metricName}</span><b>${formatMetric(m.value, m.unit)}</b><i>${m.quality || 'NO_DATA'}</i></div>`).join('');
}

function stationTrendHtml(detail) {
  const series = detail.historySeries || [];
  if (series.length) {
    return series.slice(0, 4).map((s) => {
      const values = (s.points || []).map((p) => Number(p.value)).filter(Number.isFinite);
      return `<div class="station-trend-line"><span>${s.metricName}</span>${stationSparkline(values)}<b>${values.length}点</b></div>`;
    }).join('');
  }
  const values = (detail.metrics || []).slice(0, 8).map((m, index) => {
    const n = Number(m.value);
    return Number.isFinite(n) ? Math.max(12, Math.min(96, n)) : 24 + index * 9;
  });
  if (!values.length) return '<div class="station-empty">暂无趋势数据。接入 telemetry_data 后会显示负荷曲线。</div>';
  return `<div class="station-mini-chart">${values.map((v) => `<span style="height:${v}%"></span>`).join('')}</div><div class="station-empty">当前为最新值快照趋势占位，后续接 history 接口展示真实时间曲线。</div>`;
}

function stationAlarmsHtml(detail) {
  const alarms = detail.openAlarms || [];
  if (!alarms.length) return '<div class="station-empty">当前没有未关闭告警。</div>';
  return alarms.slice(0, 8).map((a) => `<div class="station-tab-row alarm"><span>${a.title || a.metric_name}</span><b>${a.value_text || a.level}</b><i>${a.status || 'OPEN'}</i></div>`).join('');
}

function stationChildrenHtml(detail) {
  const children = detail.children || [];
  if (!children.length) return '<div class="station-empty">暂无子设备。把变压器、泵组、空压机或制冷机挂到该站房资产下后会显示。</div>';
  return children.slice(0, 16).map((a) => `<div class="station-tab-row child"><span>${a.name || a.asset_code}</span><b>${a.asset_type || a.level_code}</b><button type="button" data-focus-asset="${a.asset_code}">${a.status || 'FOCUS'}</button></div>`).join('');
}

function stationSparkline(values) {
  if (!values.length) return '<div class="station-empty">暂无历史点</div>';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((v, i) => {
    const x = (i / Math.max(1, values.length - 1)) * 120;
    const y = 30 - ((v - min) / span) * 24 - 3;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return `<svg class="station-spark" viewBox="0 0 120 32" preserveAspectRatio="none"><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
}
