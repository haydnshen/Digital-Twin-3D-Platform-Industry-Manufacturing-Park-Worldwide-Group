// 后端接口：除站房详情外都需要登录(管理员工具)，游客不会发出这些请求。
import { authHeaders, getAuthToken } from './auth-client.js';

export function apiBase() {
  return location.port === '5174' ? `${location.protocol}//${location.hostname}:3000` : '';
}

async function authedFetch(url, opts = {}) {
  if (!getAuthToken()) throw new Error('请先登录');
  return fetch(url, { ...opts, headers: authHeaders(opts.headers || {}) });
}

// 站房详情：公开演示站对访客开放；未开放时后端返回 401，由调用方按"无模型"处理
export async function fetchStationDetail(assetCode) {
  const res = await fetch(`${apiBase()}/api/stations/${encodeURIComponent(assetCode)}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`station ${assetCode} failed: ${res.status}`);
  return res.json();
}

const friendly = (status, body) => body?.message || {
  401: '登录已过期，请重新登录',
  403: '当前账号没有管理员权限',
  408: '上传超时，请换个网络再试',
  413: '文件超过服务器允许的大小',
}[status] || `服务器返回 ${status}`;

export async function fetchStationModels(siteCode) {
  const res = await authedFetch(`${apiBase()}/api/models/stations?siteCode=${encodeURIComponent(siteCode)}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(friendly(res.status, body));
  return body;
}

export async function activateStationModel(assetCode, versionId) {
  const res = await authedFetch(`${apiBase()}/api/models/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assetCode, versionId }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(friendly(res.status, body));
  return body;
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

// 用 XHR 而不是 fetch：需要上传进度
export function uploadModelFile(file, { siteCode = '', assetCode = '', modelType = '', onProgress, signal } = {}) {
  const form = new FormData();
  form.append('siteCode', siteCode);
  form.append('assetCode', assetCode);
  form.append('modelType', modelType);
  form.append('file', file, file.name);
  return new Promise((resolve, reject) => {
    if (!getAuthToken()) { reject(new Error('登录已过期，请重新登录')); return; }
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${apiBase()}/api/model-uploads`);
    Object.entries(authHeaders()).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.upload.onload = () => onProgress?.(1);
    xhr.onload = () => {
      let body = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* 代理层返回的不是 JSON */ }
      if (xhr.status === 201) resolve(body);
      else reject(new Error(friendly(xhr.status, body)));
    };
    xhr.onerror = () => reject(new Error('网络中断，请检查网络后重试'));
    xhr.onabort = () => reject(new Error('已取消上传'));
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.send(form);
  });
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
