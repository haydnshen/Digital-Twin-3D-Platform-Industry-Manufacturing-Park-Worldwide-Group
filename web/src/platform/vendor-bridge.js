// ==========================================================================
// 供应商运行端 postMessage 安全桥 (Phase A)
// --------------------------------------------------------------------------
// 职责：
//   1. sendVendorMessage() —— 平台 → iframe，仅允许出站 action 白名单，
//      targetOrigin 锁死为 runtimeOrigin，生产禁止 "*"。
//   2. createVendorMessageListener() —— iframe → 平台，逐条校验 origin / action /
//      payload，命中后才转成平台事件；origin 与 action 任何一项不匹配一律丢弃。
//   3. postMessageAudit() —— 关键消息落审计接口 (best-effort)。
//
// 硬性安全边界 (永不放宽)：
//   - 禁止 eval / new Function / 任意 JS 执行。
//   - 禁止根据消息内容做任意 URL 跳转 (location.href / window.open)。
//   - 禁止根据消息内容读写 localStorage / sessionStorage / cookie。
//   - 禁止用 "*" 作为 targetOrigin；allowedOrigins 中的 "*" 不被当作通配放行。
//   - 只读取 payload 的已知字段，整包 payload 交给平台固定的 handlers，无注入面。
// ==========================================================================
import { apiBase } from '../data/data-client.js';
import { authHeaders } from '../data/auth-client.js';

const PLATFORM_SOURCE = 'industrial-park-platform';
const VENDOR_SOURCE = 'shanhaijing';

// 出站 action 白名单：平台 → 供应商运行端
export const OUTBOUND_ACTIONS = new Set([
  'locateAsset', // 定位资产 (Phase B)
  'openStation', // 打开站房 (Phase B)
  'switchSite', // 切换基地 (Phase B)
  'setOption', // 设置运行端选项
  'requestDataRefresh', // 请求刷新数据
]);

// 入站 action 白名单：供应商运行端 → 平台
export const INBOUND_ACTIONS = new Set([
  'assetSelected', // 选中资产
  'alarmSelected', // 选中告警
  'stationSelected', // 选中站房
  'sceneReady', // 场景就绪
  'runtimeError', // 运行端报错
  'requestDataRefresh', // 请求刷新数据
]);

// --- 小工具 --------------------------------------------------------------
function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function newRequestId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch { /* ignore */ }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// 解析出可用于 postMessage 的 targetOrigin；禁止 "*"。
function resolveTargetOrigin(config) {
  const origin = (config && typeof config.runtimeOrigin === 'string') ? config.runtimeOrigin.trim() : '';
  if (!origin || origin === '*') return null; // 生产/开发一律拒绝通配
  return origin;
}

// 解析允许的 origin 集合；显式剔除 "*" (不允许通配放行)。
function resolveAllowedOrigins(config) {
  const list = Array.isArray(config?.allowedOrigins) ? config.allowedOrigins : [];
  const safe = new Set();
  for (const o of list) {
    const s = String(o).trim();
    if (s && s !== '*') safe.add(s);
  }
  return safe;
}

// --- 出站：平台 → iframe ------------------------------------------------
// 返回 true=已发送，false=被安全策略拒绝 (调用方可选记录审计/告警)。
export function sendVendorMessage(iframeEl, config, action, payload = {}) {
  if (!iframeEl || typeof iframeEl.postMessage !== 'function') {
    console.warn('[vendor-bridge] 缺少可用 iframe contentWindow，消息未发送:', action);
    return false;
  }
  if (!OUTBOUND_ACTIONS.has(action)) {
    console.warn('[vendor-bridge] 出站 action 不在白名单，已拒绝:', action);
    return false;
  }
  if (!isPlainObject(payload)) {
    console.warn('[vendor-bridge] payload 必须是对象，已拒绝:', action);
    return false;
  }
  const targetOrigin = resolveTargetOrigin(config);
  if (!targetOrigin) {
    console.warn('[vendor-bridge] runtimeOrigin 未配置或为 "*"，已拒绝发送 (生产禁止通配):', action);
    return false;
  }

  const envelope = {
    source: PLATFORM_SOURCE,
    action,
    requestId: newRequestId(),
    payload,
  };
  try {
    iframeEl.postMessage(envelope, targetOrigin);
    return true;
  } catch (err) {
    console.warn('[vendor-bridge] postMessage 发送失败:', action, err?.message);
    return false;
  }
}

// --- Phase B: 出站语义封装 (sendFn = 活动供应商 iframe 的 send 闭包) -----
// 这些只构造白名单内的 payload，真正的 origin/action/payload 校验仍在
// sendVendorMessage (经 send 闭包) 内完成。返回 true=已发送。
export function locateAsset(sendFn, asset = {}) {
  if (typeof sendFn !== 'function') return false;
  const assetCode = String(asset.assetCode || '').trim();
  if (!assetCode) { console.warn('[vendor-bridge] locateAsset 缺少 assetCode'); return false; }
  return sendFn('locateAsset', {
    assetCode,
    siteCode: String(asset.siteCode || ''),
    vendorElementId: String(asset.vendorElementId || ''),
    vendorProjectId: String(asset.vendorProjectId || ''),
    level: String(asset.level || ''),
  });
}

export function openStation(sendFn, station = {}) {
  if (typeof sendFn !== 'function') return false;
  const stationCode = String(station.stationCode || station.assetCode || '').trim();
  if (!stationCode) { console.warn('[vendor-bridge] openStation 缺少 stationCode'); return false; }
  return sendFn('openStation', {
    stationCode,
    siteCode: String(station.siteCode || ''),
    vendorElementId: String(station.vendorElementId || ''),
  });
}

export function switchSite(sendFn, site = {}) {
  if (typeof sendFn !== 'function') return false;
  const siteCode = String(site.siteCode || '').trim();
  if (!siteCode) { console.warn('[vendor-bridge] switchSite 缺少 siteCode'); return false; }
  return sendFn('switchSite', { siteCode, vendorProjectId: String(site.vendorProjectId || '') });
}

// --- 入站：iframe → 平台 ------------------------------------------------
// handlers: { assetSelected(payload, env), alarmSelected(...), ... , onAny(event) }
// 返回一个可 removeEventListener 的监听器函数；销毁时务必调用 stop()。
export function createVendorMessageListener(config, handlers = {}) {
  const allowed = resolveAllowedOrigins(config);
  if (allowed.size === 0) {
    console.warn('[vendor-bridge] allowedOrigins 为空或仅含 "*"，入站消息将全部被拒绝');
  }

  function onMessage(event) {
    // 1) origin 白名单：精确匹配，"*" 不作为通配放行。
    if (!allowed.has(event.origin)) return;

    const data = event.data;
    if (!isPlainObject(data)) return; // 非对象信封一律丢弃

    // 2) source 标记 (宽松：未声明也放行到 action 校验，但优先识别供应商来源)
    // 不信任 source 字段做安全决策，仅作日志辅助。

    // 3) action 白名单
    const action = typeof data.action === 'string' ? data.action : '';
    if (!action || !INBOUND_ACTIONS.has(action)) {
      console.warn('[vendor-bridge] 入站 action 不在白名单，已丢弃:', action || '(empty)', 'from', event.origin);
      return;
    }

    // 4) payload 必须是对象
    const payload = isPlainObject(data.payload) ? data.payload : {};

    // 5) 转发到平台固定 handlers (无任意执行/跳转/storage 面)
    const envelope = {
      source: data.source || VENDOR_SOURCE,
      action,
      requestId: typeof data.requestId === 'string' ? data.requestId : '',
      origin: event.origin,
      payload,
    };
    try {
      handlers.onAny?.(envelope);
      const fn = handlers[action];
      if (typeof fn === 'function') fn(payload, envelope);
    } catch (err) {
      console.warn('[vendor-bridge] 处理入站消息异常:', action, err?.message);
    }
  }

  window.addEventListener('message', onMessage);

  return {
    stop() { window.removeEventListener('message', onMessage); },
    allowedOrigins: allowed,
  };
}

// --- 审计：关键消息落库 (best-effort) -----------------------------------
// direction: 'inbound' | 'outbound'；记录定位/选中/告警/站房/刷新等关键动作。
export async function postMessageAudit({ direction, action, siteCode, assetCode, payload } = {}) {
  try {
    await fetch(`${apiBase()}/api/vendor/shanhaijing/message-audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ direction, action, siteCode, assetCode, payload }),
    });
  } catch {
    /* 审计为 best-effort，失败不影响主流程 */
  }
}
