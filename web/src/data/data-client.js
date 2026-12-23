// 需要登录的后端接口(管理员工具)。游客不发任何请求，避免 401 噪音。
import { authHeaders, getAuthToken } from './auth-client.js';

export function apiBase() {
  return location.port === '5174' ? `${location.protocol}//${location.hostname}:3000` : '';
}

async function authedFetch(url, opts = {}) {
  if (!getAuthToken()) throw new Error('请先登录');
  return fetch(url, { ...opts, headers: authHeaders(opts.headers || {}) });
}

export async function fetchStationDetail(assetCode) {
  const res = await authedFetch(`${apiBase()}/api/stations/${encodeURIComponent(assetCode)}`);
  if (!res.ok) throw new Error(`station ${assetCode} failed: ${res.status}`);
  return res.json();
}

export async function fetchAssets(limit = 2000) {
  const res = await authedFetch(`${apiBase()}/api/assets?limit=${encodeURIComponent(limit)}`);
  if (!res.ok) throw new Error(`assets failed: ${res.status}`);
  return res.json();
}

export async function saveAssetSlotBinding(assetCode, slotRef) {
  const res = await authedFetch(`${apiBase()}/api/assets/${encodeURIComponent(assetCode)}/slot-binding`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ slotRef, modelRef: slotRef }),
  });
  if (!res.ok) throwApiError(res, `slot binding ${assetCode}`);
  return res.json();
}

export async function saveSupplierPackage(payload) {
  const res = await authedFetch(`${apiBase()}/api/supplier-packages`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throwApiError(res, 'supplier package');
  return res.json();
}

export async function fetchSupplierPackages() {
  const res = await authedFetch(`${apiBase()}/api/supplier-packages`, {
    headers: authHeaders(),
  });
  if (!res.ok) throwApiError(res, 'supplier packages');
  return res.json();
}

export async function updateSupplierPackageStatus(id, status, reviewNote = '') {
  const res = await authedFetch(`${apiBase()}/api/supplier-packages/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ status, reviewNote }),
  });
  if (!res.ok) throwApiError(res, 'supplier package status');
  return res.json();
}

export async function fetchModelVersions(supplierPackageId = '') {
  const q = supplierPackageId ? `?supplierPackageId=${encodeURIComponent(supplierPackageId)}` : '';
  const res = await authedFetch(`${apiBase()}/api/model-versions${q}`);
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
  const res = await authedFetch(`${apiBase()}/api/model-uploads`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) throwApiError(res, 'model upload');
  return res.json();
}

export async function fetchReadiness() {
  const res = await authedFetch(`${apiBase()}/api/readiness`);
  if (!res.ok && res.status !== 503) throwApiError(res, 'readiness');
  return res.json();
}

function throwApiError(res, label) {
  if (res.status === 401) throw new Error(`${label} failed: 401 未登录或登录已过期`);
  if (res.status === 403) throw new Error(`${label} failed: 403 当前账号权限不足`);
  throw new Error(`${label} failed: ${res.status}`);
}
