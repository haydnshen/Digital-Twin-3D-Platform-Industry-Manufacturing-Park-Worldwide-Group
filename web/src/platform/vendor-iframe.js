// ==========================================================================
// 供应商运行端 iframe 容器 (Phase A)
// --------------------------------------------------------------------------
// 职责：
//   1. 从 /api/vendor/shanhaijing/config 读取公开配置 (后端无凭证)。
//   2. enabled=false 或 runtimeUrl 为空 → 渲染"供应商运行端未启用"空态，
//      并返回 state='disabled'，让平台壳回退到现有 layout 骨架。
//   3. 启用且配置有效 → 创建 sandbox iframe 嵌入 runtimeUrl，挂载安全桥。
//   4. 提供 loading / error / disabled 三态，加载失败显式报错不白屏。
//
// 原则：
//   - 绝不影响 native Three.js 页面 (twin-3d 由平台壳单独处理)。
//   - 绝不把供应商 URL/origin 硬编码进代码，全部来自后端配置。
//   - iframe 安全：sandbox 收紧 + postMessage 走 vendor-bridge 白名单。
// ==========================================================================
import { fetchVendorConfig } from '../data/data-client.js';
import { createVendorMessageListener, sendVendorMessage, postMessageAudit } from './vendor-bridge.js';

const VENDOR_PAGE_PARAM = 'platformPage';

let cachedConfig = null;
let configLoading = null;

// 拉取并缓存供应商公开配置 (后端不返回凭证)。
export async function loadVendorRuntimeConfig({ force = false } = {}) {
  if (cachedConfig && !force) return cachedConfig;
  if (!configLoading) {
    configLoading = fetchVendorConfig()
      .finally(() => { configLoading = null; });
  }
  cachedConfig = await configLoading;
  return cachedConfig;
}

// 配置是否可用于嵌入运行端 iframe。
function isRuntimeUsable(config) {
  if (!config || !config.enabled) return false;
  if (!config.runtimeUrl || !/^https?:\/\//i.test(config.runtimeUrl)) return false;
  return true;
}

// 渲染供应商运行端到 container。
// opts: { page, handlers?, context? }
// 返回 { state: 'ready'|'disabled'|'error', cleanup }。state !== 'ready' 时调用方应回退 layout。
export async function renderVendorRuntime(container, opts = {}) {
  if (!container) return { state: 'error', cleanup: () => {} };
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'vendor-runtime-root';
  container.appendChild(root);

  let config;
  try {
    config = await loadVendorRuntimeConfig();
  } catch (err) {
    renderDisabled(root, '供应商配置读取失败', err?.message || 'network');
    return { state: 'disabled', cleanup: () => {} };
  }

  if (!isRuntimeUsable(config)) {
    renderDisabled(root, '供应商运行端未启用', disabledHint(config));
    return { state: 'disabled', cleanup: () => {} };
  }

  return mountIframe(root, config, opts);
}

// --- 挂载 iframe + 桥 ---------------------------------------------------
function mountIframe(root, config, opts = {}) {
  const page = opts.page || {};

  const head = document.createElement('div');
  head.className = 'vendor-runtime-head';
  head.innerHTML = `<div><b>${escapeHtml(page.title || '供应商运行端')}</b><span>${escapeHtml(page.description || '山海鲸运行端嵌入')}</span></div><em>${escapeHtml(page.code || 'M??')} · 供应商运行端</em>`;
  root.appendChild(head);

  const stage = document.createElement('div');
  stage.className = 'vendor-runtime-stage';
  root.appendChild(stage);

  const loading = document.createElement('div');
  loading.className = 'vendor-runtime-loading';
  loading.textContent = '正在加载供应商运行端…';
  stage.appendChild(loading);

  const iframe = document.createElement('iframe');
  iframe.className = 'vendor-runtime-iframe';
  iframe.title = page.title || '供应商运行端';
  // sandbox：允许运行端自身脚本与同源会话，但禁止顶层跳转/弹窗逃逸；
  // 真正的跨域消息安全由 vendor-bridge 的 origin/action 白名单保证。
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-forms');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('loading', 'lazy');
  iframe.setAttribute('allow', 'fullscreen; autoplay; encrypted-media; picture-in-picture');
  iframe.src = buildSrc(config.runtimeUrl, page);

  let settled = false;
  const onError = () => {
    if (settled) return;
    settled = true;
    loading.remove();
    renderError(stage, '供应商运行端加载失败', originOf(config.runtimeUrl));
  };
  const onLoad = () => {
    if (settled) return;
    settled = true;
    loading.remove();
    iframe.classList.add('is-ready');
    postMessageAudit({ direction: 'outbound', action: 'sceneReady', siteCode: opts.context?.siteCode });
  };

  iframe.addEventListener('load', onLoad);
  iframe.addEventListener('error', onError);
  // 超时兜底：长时间未 load 也给个明确错误，避免一直转圈
  const timeout = setTimeout(() => { if (!settled) onError(); }, 20000);

  stage.appendChild(iframe);

  // 入站安全桥
  const handlers = buildHandlers(opts.handlers, opts.context);
  const bridge = createVendorMessageListener(config, handlers);

  const cleanup = () => {
    clearTimeout(timeout);
    bridge.stop();
    iframe.removeEventListener('load', onLoad);
    iframe.removeEventListener('error', onError);
    root.innerHTML = '';
  };

  return {
    state: 'ready',
    cleanup,
    iframe,
    send: (action, payload) => sendVendorMessage(iframe.contentWindow, config, action, payload),
  };
}

// 默认入站 handlers：审计 + 派发 window 自定义事件，便于上层(后续 Phase)接入。
function buildHandlers(extra = {}, context = {}) {
  const dispatch = (name, detail) => {
    try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch { /* ignore */ }
  };
  return {
    assetSelected(payload, env) {
      postMessageAudit({ direction: 'inbound', action: 'assetSelected', siteCode: payload.siteCode, assetCode: payload.assetCode, payload });
      dispatch('vendor:asset-selected', { payload, env });
      extra.assetSelected?.(payload, env);
    },
    alarmSelected(payload, env) {
      postMessageAudit({ direction: 'inbound', action: 'alarmSelected', siteCode: payload.siteCode, assetCode: payload.assetCode, payload });
      dispatch('vendor:alarm-selected', { payload, env });
      extra.alarmSelected?.(payload, env);
    },
    stationSelected(payload, env) {
      postMessageAudit({ direction: 'inbound', action: 'stationSelected', siteCode: payload.siteCode, assetCode: payload.assetCode, payload });
      dispatch('vendor:station-selected', { payload, env });
      extra.stationSelected?.(payload, env);
    },
    sceneReady(payload, env) {
      dispatch('vendor:scene-ready', { payload, env });
      extra.sceneReady?.(payload, env);
    },
    runtimeError(payload, env) {
      postMessageAudit({ direction: 'inbound', action: 'runtimeError', payload });
      dispatch('vendor:runtime-error', { payload, env });
      extra.runtimeError?.(payload, env);
    },
    requestDataRefresh(payload, env) {
      dispatch('vendor:request-data-refresh', { payload, env });
      extra.requestDataRefresh?.(payload, env);
    },
  };
}

// --- 状态视图 -----------------------------------------------------------
function renderDisabled(root, title, hint) {
  const box = document.createElement('div');
  box.className = 'vendor-runtime-state is-disabled';
  box.innerHTML = `<div class="vendor-state-ico">⊘</div><b>${escapeHtml(title)}</b><p>${escapeHtml(hint)}</p><small>平台回退到原生工作台布局</small>`;
  root.innerHTML = '';
  root.appendChild(box);
}

function renderError(stage, title, hint) {
  const box = document.createElement('div');
  box.className = 'vendor-runtime-state is-error';
  box.innerHTML = `<div class="vendor-state-ico">⚠</div><b>${escapeHtml(title)}</b><p>${escapeHtml(hint)}</p><small>请检查供应商运行端地址与网络/跨域配置</small>`;
  stage.appendChild(box);
}

function disabledHint(config) {
  if (!config) return '未读取到供应商配置。';
  if (config.__error) return `配置接口不可用 (${config.__error})。`;
  if (!config.enabled) return '运维侧未开启供应商运行端嵌入 (SHANHAIJING_ENABLED=0)。';
  if (!config.runtimeUrl) return '已启用但运行端地址(runtimeUrl)未配置。';
  return '运行端地址无效，请检查 SHANHAIJING_RUNTIME_URL。';
}

// --- 工具 ---------------------------------------------------------------
function buildSrc(runtimeUrl, page) {
  if (!page?.id) return runtimeUrl;
  const u = new URL(runtimeUrl, location.origin);
  try {
    u.searchParams.set(VENDOR_PAGE_PARAM, page.id);
  } catch { /* runtimeUrl 已是绝对地址，正常情况不会抛 */ }
  return u.toString();
}

function originOf(url) {
  try { return new URL(url, location.origin).origin; } catch { return ''; }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
