// 实时数据客户端：连接「后端」WebSocket 获取遥测广播。
// 不直连 EMQX，避免在前端暴露 MQTT 凭证 (SPEC B0 / 架构基线)。
// 仅把数据交给上层，由上层决定只刷新当前选中/可见对象。
import { authHeaders } from './auth-client.js';

export function apiBase() {
  return location.port === '5174' ? `${location.protocol}//${location.hostname}:3000` : '';
}

// 供应商运行端公开配置 (后端不返回任何凭证)。失败时回退 disabled 空态，不抛错。
export async function fetchVendorConfig() {
  try {
    const res = await fetch(`${apiBase()}/api/vendor/shanhaijing/config`, { headers: authHeaders() });
    if (!res.ok) return disabledVendorConfig(`HTTP ${res.status}`);
    const data = await res.json();
    return normalizeVendorConfig(data);
  } catch (err) {
    return disabledVendorConfig(err?.message || 'network');
  }
}

export function disabledVendorConfig(reason = 'unavailable') {
  return {
    vendor: 'shanhaijing',
    enabled: false,
    runtimeUrl: '',
    runtimeOrigin: '',
    editorEnabled: false,
    editorUrl: '',
    editorOrigin: '',
    allowedOrigins: [],
    visitorMode: true,
    ssoMode: 'none',
    ssoEnabled: false,
    projectId: '',
    featureFlags: { embedRuntime: false, embedEditor: false, useVendorDataManager: false, useVendorReports: false },
    __error: reason,
  };
}

export function normalizeVendorConfig(data = {}) {
  return {
    vendor: data.vendor || 'shanhaijing',
    enabled: data.enabled === true,
    runtimeUrl: typeof data.runtimeUrl === 'string' ? data.runtimeUrl : '',
    runtimeOrigin: typeof data.runtimeOrigin === 'string' ? data.runtimeOrigin : '',
    editorEnabled: data.editorEnabled === true,
    editorUrl: typeof data.editorUrl === 'string' ? data.editorUrl : '',
    editorOrigin: typeof data.editorOrigin === 'string' ? data.editorOrigin : '',
    allowedOrigins: Array.isArray(data.allowedOrigins) ? data.allowedOrigins.filter(Boolean) : [],
    visitorMode: data.visitorMode !== false,
    ssoMode: data.ssoMode || 'none',
    ssoEnabled: data.ssoEnabled === true,
    projectId: data.projectId || '',
    featureFlags: {
      embedRuntime: data.featureFlags?.embedRuntime !== false,
      embedEditor: data.featureFlags?.embedEditor === true,
      useVendorDataManager: data.featureFlags?.useVendorDataManager === true,
      useVendorReports: data.featureFlags?.useVendorReports !== false,
    },
  };
}

// --- Phase B: 本地资产映射 / 项目登记 (写操作需 OPERATOR+，由后端 RBAC 守卫) ---
export async function fetchVendorBindings({ siteCode = '', assetCode = '', vendorElementId = '' } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  if (assetCode) params.set('assetCode', assetCode);
  if (vendorElementId) params.set('vendorElementId', vendorElementId);
  const qs = params.toString();
  const res = await fetch(`${apiBase()}/api/vendor/shanhaijing/bindings${qs ? `?${qs}` : ''}`, { headers: authHeaders() });
  if (!res.ok) return { items: [], total: 0, error: `HTTP ${res.status}` };
  return res.json();
}

export async function saveVendorBinding(binding) {
  const res = await fetch(`${apiBase()}/api/vendor/shanhaijing/bindings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(binding),
  });
  return resJson(res);
}

export async function updateVendorBinding(id, binding) {
  const res = await fetch(`${apiBase()}/api/vendor/shanhaijing/bindings/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(binding),
  });
  return resJson(res);
}

export async function deleteVendorBinding(id) {
  const res = await fetch(`${apiBase()}/api/vendor/shanhaijing/bindings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  return resJson(res);
}

export async function fetchVendorProjects({ siteCode = '' } = {}) {
  const qs = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/vendor/shanhaijing/projects${qs}`, { headers: authHeaders() });
  if (!res.ok) return { items: [], total: 0, error: `HTTP ${res.status}` };
  return res.json();
}

export async function createVendorProjectLocal(payload) {
  const res = await fetch(`${apiBase()}/api/vendor/shanhaijing/projects/local`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(payload),
  });
  return resJson(res);
}

// --- Phase D: 编辑端配置 (admin/studio) / SSO 元数据 ---
export async function fetchVendorEditorConfig() {
  try {
    const res = await fetch(`${apiBase()}/api/vendor/shanhaijing/editor-config`, { headers: authHeaders() });
    if (res.status === 403) return { __forbidden: true };
    if (res.status === 401) return { __forbidden: true, __reason: '需要登录' };
    if (!res.ok) return { enabled: false, __error: `HTTP ${res.status}` };
    return res.json();
  } catch (err) {
    return { enabled: false, __error: err?.message || 'network' };
  }
}

export async function fetchVendorSsoMetadata() {
  try {
    const res = await fetch(`${apiBase()}/api/vendor/shanhaijing/sso/metadata`, { headers: authHeaders() });
    if (!res.ok) return { configured: false, __error: `HTTP ${res.status}` };
    return res.json();
  } catch (err) {
    return { configured: false, __error: err?.message || 'network' };
  }
}

async function resJson(res) {
  const text = await res.text();
  let body = {};
  if (text) { try { body = JSON.parse(text); } catch { body = { raw: text }; } }
  return { ok: res.ok, status: res.status, body };
}

export async function fetchTopicLayer(systemCode, siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/topic-layers/${encodeURIComponent(systemCode)}${q}`);
  if (!res.ok) throw new Error(`topic layer ${systemCode} failed: ${res.status}`);
  return res.json();
}

export async function fetchEnergySummary(siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/energy/summary${q}`);
  if (!res.ok) throw new Error(`energy summary failed: ${res.status}`);
  return res.json();
}

export async function fetchSiteOverview(siteCode) {
  const code = siteCode || 'SITE-EAST-01';
  const res = await fetch(`${apiBase()}/api/site-overview/${encodeURIComponent(code)}`);
  if (!res.ok) throw new Error(`site overview ${code} failed: ${res.status}`);
  return res.json();
}

export async function fetchObjectStatus(assetCode) {
  const res = await fetch(`${apiBase()}/api/assets/${encodeURIComponent(assetCode)}`);
  if (!res.ok) throw new Error(`object status ${assetCode} failed: ${res.status}`);
  return res.json();
}

export async function fetchAlarms({ siteCode = '', assetCode = '', status = 'OPEN', limit = 12 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  if (assetCode) params.set('assetCode', assetCode);
  if (status) params.set('status', status);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/alarms?${params.toString()}`);
  if (!res.ok) throw new Error(`alarms failed: ${res.status}`);
  return res.json();
}

export async function fetchStationDetail(assetCode) {
  const res = await fetch(`${apiBase()}/api/stations/${encodeURIComponent(assetCode)}`);
  if (!res.ok) throw new Error(`station ${assetCode} failed: ${res.status}`);
  return res.json();
}

export async function fetchStationHistory(assetCode, metricNames = []) {
  const names = metricNames.filter(Boolean).slice(0, 6).join(',');
  const q = names ? `?metricNames=${encodeURIComponent(names)}&limit=60` : '?limit=60';
  const res = await fetch(`${apiBase()}/api/stations/${encodeURIComponent(assetCode)}/history${q}`);
  if (!res.ok) throw new Error(`station history ${assetCode} failed: ${res.status}`);
  return res.json();
}

export async function fetchAssets(limit = 2000) {
  const res = await fetch(`${apiBase()}/api/assets?limit=${encodeURIComponent(limit)}`);
  if (!res.ok) throw new Error(`assets failed: ${res.status}`);
  return res.json();
}

export async function saveAssetSlotBinding(assetCode, slotRef) {
  const res = await fetch(`${apiBase()}/api/assets/${encodeURIComponent(assetCode)}/slot-binding`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ slotRef, modelRef: slotRef }),
  });
  if (!res.ok) throwApiError(res, `slot binding ${assetCode}`);
  return res.json();
}

export async function saveSupplierPackage(payload) {
  const res = await fetch(`${apiBase()}/api/supplier-packages`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'supplier package');
  return res.json();
}

export async function fetchSupplierPackages() {
  const res = await fetch(`${apiBase()}/api/supplier-packages`, {
    headers: authHeaders(),
  });
  if (!res.ok) throwApiError(res, 'supplier packages');
  return res.json();
}

export async function updateSupplierPackageStatus(id, status, reviewNote = '') {
  const res = await fetch(`${apiBase()}/api/supplier-packages/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ status, reviewNote }),
  });
  if (!res.ok) throwApiError(res, 'supplier package status');
  return res.json();
}

export async function fetchModelVersions(supplierPackageId = '') {
  const q = supplierPackageId ? `?supplierPackageId=${encodeURIComponent(supplierPackageId)}` : '';
  const res = await fetch(`${apiBase()}/api/model-versions${q}`);
  if (!res.ok) throwApiError(res, 'model versions');
  return res.json();
}

export async function uploadModelFile(file, { siteCode = '', assetCode = '', modelType = '', vendorName = '', versionNote = '' } = {}) {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('filename', file.name);
  form.append('siteCode', siteCode);
  form.append('assetCode', assetCode);
  form.append('modelType', modelType);
  form.append('vendorName', vendorName);
  form.append('versionNote', versionNote);
  const res = await fetch(`${apiBase()}/api/model-uploads`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) throwApiError(res, 'model upload');
  return res.json();
}

export async function fetchReadiness() {
  const res = await fetch(`${apiBase()}/api/readiness`);
  if (!res.ok && res.status !== 503) throwApiError(res, 'readiness');
  return res.json();
}

export async function fetchWorkorders({ assetCode = '', status = '', limit = 12 } = {}) {
  const params = new URLSearchParams();
  if (assetCode) params.set('assetCode', assetCode);
  if (status) params.set('status', status);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/workorders?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'workorders');
  return res.json();
}

export async function fetchWorkorder(id) {
  const res = await fetch(`${apiBase()}/api/workorders/${encodeURIComponent(id)}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'workorder detail');
  return res.json();
}

export async function updateWorkorderStatus(id, status, acceptanceNote = '') {
  const res = await fetch(`${apiBase()}/api/workorders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ status, acceptanceNote }),
  });
  if (!res.ok) throwApiError(res, 'workorder status');
  return res.json();
}

export async function fetchWorkorderParts(id) {
  const res = await fetch(`${apiBase()}/api/workorders/${encodeURIComponent(id)}/parts`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'workorder parts');
  return res.json();
}

export async function addWorkorderPart(id, payload) {
  const res = await fetch(`${apiBase()}/api/workorders/${encodeURIComponent(id)}/parts`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'workorder part');
  return res.json();
}

export async function fetchReportEnergy({ siteCode = '', days = 7 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('days', String(days));
  const res = await fetch(`${apiBase()}/api/reports/energy?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'energy report');
  return res.json();
}

export async function fetchReportAlarms({ siteCode = '', days = 7 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('days', String(days));
  const res = await fetch(`${apiBase()}/api/reports/alarms?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'alarms report');
  return res.json();
}

export async function fetchReportWorkorders({ days = 30 } = {}) {
  const res = await fetch(`${apiBase()}/api/reports/workorders?days=${encodeURIComponent(days)}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'workorders report');
  return res.json();
}

export async function fetchViewPresets({ role = '', siteCode = '' } = {}) {
  const params = new URLSearchParams();
  if (role) params.set('role', role);
  if (siteCode) params.set('siteCode', siteCode);
  const res = await fetch(`${apiBase()}/api/view-presets?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'view presets');
  return res.json();
}

export async function saveViewPreset(payload) {
  const res = await fetch(`${apiBase()}/api/view-presets`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'save view preset');
  return res.json();
}

export async function fetchAnnotations({ assetCode = '', resolved } = {}) {
  const params = new URLSearchParams();
  if (assetCode) params.set('assetCode', assetCode);
  if (resolved !== undefined) params.set('resolved', String(resolved));
  const res = await fetch(`${apiBase()}/api/scene-annotations?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'annotations');
  return res.json();
}

export async function saveAnnotation(payload) {
  const res = await fetch(`${apiBase()}/api/scene-annotations`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'save annotation');
  return res.json();
}

export async function resolveAnnotation(id, resolved = true) {
  const res = await fetch(`${apiBase()}/api/scene-annotations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ resolved }),
  });
  if (!res.ok) throwApiError(res, 'resolve annotation');
  return res.json();
}

export async function fetchAuditLogs({ entityType = '', entityId = '', action = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (entityType) params.set('entityType', entityType);
  if (entityId) params.set('entityId', entityId);
  if (action) params.set('action', action);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/audit-logs?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'audit logs');
  return res.json();
}

// 智能巡检
export async function fetchInspectionRoutes({ siteCode = '', status = '', limit = 200 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  if (status) params.set('status', status);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/inspection-routes?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'inspection routes');
  return res.json();
}

export async function saveInspectionRoute(payload) {
  const res = await fetch(`${apiBase()}/api/inspection-routes`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'save inspection route');
  return res.json();
}

export async function updateInspectionRoute(id, payload) {
  const res = await fetch(`${apiBase()}/api/inspection-routes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'update inspection route');
  return res.json();
}

export async function deleteInspectionRoute(id) {
  const res = await fetch(`${apiBase()}/api/inspection-routes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  if (!res.ok) throwApiError(res, 'delete inspection route');
  return res.json();
}

export async function fetchInspectionRecords(routeId) {
  const res = await fetch(`${apiBase()}/api/inspection-routes/${encodeURIComponent(routeId)}/records`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'inspection records');
  return res.json();
}

export async function saveInspectionRecord(routeId, payload) {
  const res = await fetch(`${apiBase()}/api/inspection-routes/${encodeURIComponent(routeId)}/records`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'save inspection record');
  return res.json();
}

// 安全与应急
export async function fetchSafetyFences() {
  const res = await fetch(`${apiBase()}/api/safety-fences`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'safety fences');
  return res.json();
}

export async function saveSafetyFence(payload) {
  const res = await fetch(`${apiBase()}/api/safety-fences`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'save safety fence');
  return res.json();
}

export async function fetchSafetyPermits() {
  const res = await fetch(`${apiBase()}/api/safety-permits`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'safety permits');
  return res.json();
}

export async function saveSafetyPermit(payload) {
  const res = await fetch(`${apiBase()}/api/safety-permits`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'save safety permit');
  return res.json();
}

export async function updateSafetyPermit(id, payload) {
  const res = await fetch(`${apiBase()}/api/safety-permits/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'update safety permit');
  return res.json();
}

// 视频与 AI
export async function fetchCameras() {
  const res = await fetch(`${apiBase()}/api/camera-assets`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'cameras');
  return res.json();
}

export async function saveCamera(payload) {
  const res = await fetch(`${apiBase()}/api/camera-assets`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'save camera');
  return res.json();
}

export async function fetchCameraStream(cameraId) {
  const res = await fetch(`${apiBase()}/api/camera-assets/${encodeURIComponent(cameraId)}/stream`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'camera stream');
  return res.json();
}

export async function fetchAiEvents({ assetCode = '', eventType = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (assetCode) params.set('assetCode', assetCode);
  if (eventType) params.set('eventType', eventType);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/ai-events?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'ai events');
  return res.json();
}

// SCADA 适配登记
export async function fetchScadaAdapters() {
  const res = await fetch(`${apiBase()}/api/scada-adapters`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'scada adapters');
  return res.json();
}

export async function saveScadaAdapter(payload) {
  const res = await fetch(`${apiBase()}/api/scada-adapters`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'save scada adapter');
  return res.json();
}

export async function updateScadaAdapter(id, payload) {
  const res = await fetch(`${apiBase()}/api/scada-adapters/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'update scada adapter');
  return res.json();
}

export async function fetchUsers() {
  const res = await fetch(`${apiBase()}/api/users`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'users');
  return res.json();
}

export async function fetchEdgeGateways({ siteId = '', status = '' } = {}) {
  const params = new URLSearchParams();
  if (siteId) params.set('siteId', siteId);
  if (status) params.set('status', status);
  const res = await fetch(`${apiBase()}/api/edge-gateways?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'edge gateways');
  return res.json();
}

export async function fetchPoints({ assetCode = '', metricName = '', limit = 200 } = {}) {
  const params = new URLSearchParams();
  if (assetCode) params.set('assetCode', assetCode);
  if (metricName) params.set('metricName', metricName);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/points?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'points');
  return res.json();
}

export async function fetchHistory({ assetCode, metricName = '', aggregate = '', limit = 60 } = {}) {
  if (!assetCode) throw new Error('assetCode required');
  const params = new URLSearchParams();
  params.set('assetCode', assetCode);
  if (metricName) params.set('metricName', metricName);
  if (aggregate) params.set('aggregate', aggregate);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/history?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'history');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 驾驶舱 / 综合
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchWeather(siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/weather${q}`);
  if (!res.ok) throwApiError(res, 'weather');
  return res.json();
}

export async function fetchPersonnelOnDuty(siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/personnel/on-duty${q}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'personnel on duty');
  return res.json();
}

export async function fetchComplianceSummary(siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/compliance/summary${q}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'compliance summary');
  return res.json();
}

export async function fetchCampusTour() {
  const res = await fetch(`${apiBase()}/api/campus-tour`);
  if (!res.ok) throwApiError(res, 'campus tour');
  return res.json();
}

export async function fetchNewsTicker(siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/news-ticker${q}`);
  if (!res.ok) throwApiError(res, 'news ticker');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 数据大屏
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchBigscreenKpis(siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/bigscreen/kpis${q}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'bigscreen kpis');
  return res.json();
}

export async function fetchBigscreenAlarmTicker(siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/bigscreen/alarm-ticker${q}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'bigscreen alarm ticker');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 设备资产
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchEquipmentHealth({ assetCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (assetCode) params.set('assetCode', assetCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/equipment/health?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'equipment health');
  return res.json();
}

export async function fetchEquipmentDocuments(assetCode) {
  const res = await fetch(`${apiBase()}/api/equipment/${encodeURIComponent(assetCode)}/documents`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'equipment documents');
  return res.json();
}

export async function fetchEquipmentHistory(assetCode, metricNames = []) {
  const names = metricNames.filter(Boolean).slice(0, 6).join(',');
  const q = names ? `?metricNames=${encodeURIComponent(names)}&limit=60` : '?limit=60';
  const res = await fetch(`${apiBase()}/api/equipment/${encodeURIComponent(assetCode)}/history${q}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'equipment history');
  return res.json();
}

export async function fetchEquipmentCurrentValue(assetCode) {
  const res = await fetch(`${apiBase()}/api/equipment/${encodeURIComponent(assetCode)}/current-value`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'equipment current value');
  return res.json();
}

export async function fetchSpareParts({ assetCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (assetCode) params.set('assetCode', assetCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/spare-parts?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'spare parts');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 报警与通知
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchAlarmRules({ siteCode = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/alarm-rules?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'alarm rules');
  return res.json();
}

export async function fetchPredictiveWarnings({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/predictive-warnings?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'predictive warnings');
  return res.json();
}

export async function fetchNotifications({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/notifications?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'notifications');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 安全与应急
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchGasDetectors({ siteCode = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/gas-monitor-points?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'gas detectors');
  return res.json();
}

export async function fetchFireSystems({ siteCode = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/fire-facilities?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'fire systems');
  return res.json();
}

export async function fetchEmergencyPlans({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/emergency-plans?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'emergency plans');
  return res.json();
}

export async function fetchPersonnelPositions({ siteCode = '', limit = 100 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/personnel-positions?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'personnel positions');
  return res.json();
}

export async function fetchEvacuationRoutes({ siteCode = '' } = {}) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/evacuation-routes${q}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'evacuation routes');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 管网
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchPipes({ siteCode = '', limit = 200 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/network/pipes?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'pipes');
  return res.json();
}

export async function fetchManholes({ siteCode = '', limit = 100 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/network/manholes?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'manholes');
  return res.json();
}

export async function fetchCctvNodes({ siteCode = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/network/cctv-nodes?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'cctv nodes');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 视频与 AI
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchRecordings({ cameraId = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (cameraId) params.set('cameraId', cameraId);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/video/recordings?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'video recordings');
  return res.json();
}

export async function fetchCameraPresets(cameraId) {
  const params = new URLSearchParams();
  if (cameraId) params.set('cameraId', cameraId);
  const res = await fetch(`${apiBase()}/api/camera-presets?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'camera presets');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 智能巡检
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchInspectionTasks({ siteCode = '', status = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  if (status) params.set('status', status);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/inspection-tasks?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'inspection tasks');
  return res.json();
}

export async function fetchInspectionTracks({ routeId = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (routeId) params.set('routeId', routeId);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/inspection-tracks?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'inspection tracks');
  return res.json();
}

export async function fetchInspectionReports({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/inspection-reports?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'inspection reports');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 工单与维保
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchPreventiveMaintenance({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/preventive-maintenance?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'preventive maintenance');
  return res.json();
}

export async function fetchWorkorderKpi({ siteCode = '', days = 30 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('days', String(days));
  const res = await fetch(`${apiBase()}/api/workorders/kpi?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'workorder kpi');
  return res.json();
}

export async function fetchKnowledgeBase({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/knowledge-base?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'knowledge base');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 能耗与碳排
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchCarbonSummary(siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/energy/carbon${q}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'carbon summary');
  return res.json();
}

export async function fetchEnergyOptimization(siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/energy/optimization${q}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'energy optimization');
  return res.json();
}

export async function fetchEnergyBenchmarks(siteCode) {
  const q = siteCode ? `?siteCode=${encodeURIComponent(siteCode)}` : '';
  const res = await fetch(`${apiBase()}/api/energy/benchmarks${q}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'energy benchmarks');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 工艺运行
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchProcessPointTags({ siteCode = '', limit = 200 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/process/point-tags?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'process point tags');
  return res.json();
}

export async function fetchTrendGroups({ siteCode = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/process/trend-groups?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'trend groups');
  return res.json();
}

export async function fetchOperationTickets({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/process/operation-tickets?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'operation tickets');
  return res.json();
}

export async function fetchProcessBoards({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/process/boards?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'process boards');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 报表与分析
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchCustomDashboards({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/custom-dashboards?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'custom dashboards');
  return res.json();
}

export async function createCustomDashboard(payload) {
  const res = await fetch(`${apiBase()}/api/custom-dashboards`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'create custom dashboard');
  return res.json();
}

export async function fetchCorrelations({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/correlation-analyses?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'correlations');
  return res.json();
}

export async function fetchSimulations({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/process-simulations?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'simulations');
  return res.json();
}

export async function fetchExportJobs({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/data-exports?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'export jobs');
  return res.json();
}

export async function createExportJob(payload) {
  const res = await fetch(`${apiBase()}/api/data-exports`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'create export job');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 平台治理 / 管理
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchDictionaries({ type = '', limit = 100 } = {}) {
  const params = new URLSearchParams();
  if (type) params.set('type', type);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/system-dictionaries?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'dictionaries');
  return res.json();
}

export async function fetchRolePermissions({ role = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (role) params.set('role', role);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/role-permissions?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'role permissions');
  return res.json();
}

export async function updateRolePermission(id, payload) {
  const res = await fetch(`${apiBase()}/api/role-permissions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'update role permission');
  return res.json();
}

export async function fetchBimMappings({ siteCode = '', limit = 100 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/bim-mappings?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'bim mappings');
  return res.json();
}

export async function fetchSsoSettings() {
  const res = await fetch(`${apiBase()}/api/sso-providers`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'sso settings');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 水质
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchLabRecords({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/lab-records?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'lab records');
  return res.json();
}

export async function fetchCalibrations({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/instrument-calibrations?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'calibrations');
  return res.json();
}

export async function fetchRegulatoryReports({ siteCode = '', limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/regulatory-reports?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'regulatory reports');
  return res.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 药剂
// ═══════════════════════════════════════════════════════════════════════════
export async function fetchDosingStations({ siteCode = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/dosing-stations?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'dosing stations');
  return res.json();
}

export async function fetchChemicalInventory({ siteCode = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('limit', String(limit));
  const res = await fetch(`${apiBase()}/api/chemical-inventory?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'chemical inventory');
  return res.json();
}

export async function fetchDosingConsumption({ siteCode = '', days = 7 } = {}) {
  const params = new URLSearchParams();
  if (siteCode) params.set('siteCode', siteCode);
  params.set('days', String(days));
  const res = await fetch(`${apiBase()}/api/chemical-consumption?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) throwApiError(res, 'dosing consumption');
  return res.json();
}

function throwApiError(res, label) {
  if (res.status === 401) throw new Error(`${label} failed: 401 未登录或登录已过期`);
  if (res.status === 403) throw new Error(`${label} failed: 403 当前账号权限不足`);
  throw new Error(`${label} failed: ${res.status}`);
}

export function createDataClient({ onTelemetry, onStatus, assetCodes = [] } = {}) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const host = location.hostname || 'localhost';
  // 与后端 API 同源；vite dev(5174) 下回退到后端 3000
  const port = location.port === '5174' ? '3000' : (location.port || '3000');
  const url = `${proto}://${host}:${port}/ws/telemetry`;
  let ws;
  let timer;
  let currentAssetCodes = new Set(assetCodes.filter(Boolean));
  let broadcastAll = false;

  function sendSubscriptions() {
    if (ws && ws.readyState === WebSocket.OPEN && currentAssetCodes.size > 0) {
      ws.send(JSON.stringify({ action: 'subscribe', assetCodes: Array.from(currentAssetCodes) }));
    }
  }

  function connect() {
    try {
      ws = new WebSocket(url);
    } catch {
      reconnect();
      return;
    }
    ws.onopen = () => {
      onStatus && onStatus('online');
      sendSubscriptions();
    };
    ws.onclose = () => { onStatus && onStatus('offline'); reconnect(); };
    ws.onerror = () => onStatus && onStatus('error');
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'connected') {
          broadcastAll = msg.broadcastAll === true;
          return;
        }
        if (msg.type === 'subscribed') return;
        const data = msg.data || msg;
        const deviceId = data.deviceId || data.assetCode;
        if (deviceId) onTelemetry && onTelemetry(deviceId, data);
      } catch { /* 忽略非 JSON */ }
    };
  }
  function reconnect() {
    clearTimeout(timer);
    timer = setTimeout(connect, 4000);
  }

  connect();
  return {
    close: () => { clearTimeout(timer); ws && ws.close(); },
    subscribe(assetCodesToAdd) {
      let changed = false;
      for (const code of assetCodesToAdd) {
        if (!code) continue;
        const c = String(code);
        if (!currentAssetCodes.has(c)) { currentAssetCodes.add(c); changed = true; }
      }
      if (changed || broadcastAll) sendSubscriptions();
    },
    unsubscribe(assetCodesToRemove) {
      for (const code of assetCodesToRemove) {
        if (!code) continue;
        currentAssetCodes.delete(String(code));
      }
    },
    getBroadcastAll: () => broadcastAll,
  };
}
