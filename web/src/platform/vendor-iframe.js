// ==========================================================================
// 三维编辑/运行端 iframe 容器 (自托管开源 three-editor，已替换商业山海鲸)
// --------------------------------------------------------------------------
// 运行端 renderVendorRuntime():
//   1. 读取静态本地配置 (data-client.js fetchVendorConfig，同源 /editor/，无后端/无凭证)。
//   2. enabled=false 或 runtimeUrl 无效 → "未启用"空态，返回 state='disabled' 让壳回退 layout。
//   3. 启用且有效 → sandbox iframe 嵌入 runtimeUrl + 安全桥；loading/error 状态。
//
// 编辑端 renderVendorEditor()：
//   - 门禁：editorEnabled + editorUrl + editorOrigin，
//     任一不满足 → disabled/forbidden 空态，绝不嵌入。
//   - 编辑端 sandbox 比运行端更严 (无 popups/forms/top-nav)。
//
// 原则：
//   - 绝不影响 native Three.js 页面 (twin-3d 由平台壳单独处理)。
//   - 编辑器同源自托管 (URL/origin 固定为 location.origin + /editor/)，无外部 SaaS。
//   - iframe 安全：sandbox 收紧 + postMessage 走 vendor-bridge 白名单 (与 editor/src/host-bridge.js 对接)。
// ==========================================================================
import { fetchVendorConfig, fetchVendorEditorConfig } from '../data/data-client.js';
import { createVendorMessageListener, sendVendorMessage, postMessageAudit } from './vendor-bridge.js';

const VENDOR_PAGE_PARAM = 'platformPage';

let cachedConfig = null;
let configLoading = null;

// 拉取并缓存供应商运行端公开配置 (后端不返回凭证)。
export async function loadVendorRuntimeConfig({ force = false } = {}) {
  if (cachedConfig && !force) return cachedConfig;
  if (!configLoading) {
    configLoading = fetchVendorConfig().finally(() => { configLoading = null; });
  }
  cachedConfig = await configLoading;
  return cachedConfig;
}

// 嵌入 URL 是否合法：同源自托管路径(/editor/...) 或 http(s) 绝对 URL。
function isValidEmbedUrl(url) {
  return typeof url === 'string' && (/^https?:\/\//i.test(url) || url.startsWith('/'));
}

// 运行端配置是否可用于嵌入。
function isRuntimeUsable(config) {
  if (!config || !config.enabled) return false;
  if (!isValidEmbedUrl(config.runtimeUrl)) return false;
  return true;
}

// --- 运行端 -------------------------------------------------------------
// opts: { page, handlers?, context? }
// 返回 { state: 'ready'|'disabled'|'error', cleanup, config?, send? }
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

  return mountIframe(root, {
    url: config.runtimeUrl,
    targetOrigin: config.runtimeOrigin,
    allowedOrigins: config.allowedOrigins,
    page: opts.page,
    title: opts.page?.title || '供应商运行端',
    subtitle: opts.page?.description || 'three-editor 运行端嵌入',
    tag: `${opts.page?.code || 'M??'} · 供应商运行端`,
    sandbox: 'allow-scripts allow-same-origin allow-popups allow-forms',
    context: opts.context,
    handlers: opts.handlers,
    config,
  });
}

// --- 编辑端 (Phase D，严格门禁) -----------------------------------------
// opts: { page, handlers?, context? }
// 返回 { state: 'ready'|'disabled'|'forbidden'|'error', cleanup, config?, send? }
export async function renderVendorEditor(container, opts = {}) {
  if (!container) return { state: 'error', cleanup: () => {} };
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'vendor-runtime-root';
  container.appendChild(root);

  let editor;
  try {
    editor = await fetchVendorEditorConfig();
  } catch (err) {
    renderDisabled(root, '编辑端配置读取失败', err?.message || 'network');
    return { state: 'disabled', cleanup: () => {} };
  }

  // 后端 403/401 → 当前用户非 admin/studio
  if (editor.__forbidden) {
    renderForbidden(root, '无权访问供应商编辑端', editor.__reason || '需要管理员 / studio 权限');
    return { state: 'forbidden', cleanup: () => {} };
  }

  // 严格门禁：必须 enabled + editorUrl + editorOrigin
  if (!editor.enabled || !isValidEmbedUrl(editor.editorUrl || '') || !editor.editorOrigin) {
    renderDisabled(root, '供应商编辑端未启用', editorDisabledHint(editor));
    return { state: 'disabled', cleanup: () => {} };
  }

  return mountIframe(root, {
    url: editor.editorUrl,
    targetOrigin: editor.editorOrigin,
    allowedOrigins: [editor.editorOrigin],
    page: opts.page,
    title: opts.page?.title || '供应商编辑端',
    subtitle: 'three-editor 编辑端嵌入',
    tag: `${opts.page?.code || 'M??'} · 供应商编辑端`,
    // 编辑端更严：去掉 popups/forms，禁止弹窗与表单提交逃逸
    sandbox: 'allow-scripts allow-same-origin',
    context: opts.context,
    handlers: opts.handlers,
    config: { runtimeOrigin: editor.editorOrigin, allowedOrigins: [editor.editorOrigin] },
  });
}

// --- 通用挂载 iframe + 桥 ----------------------------------------------
function mountIframe(root, {
  url, targetOrigin, allowedOrigins = [], page = {}, title, subtitle, tag,
  sandbox, context = {}, handlers: extraHandlers, config,
}) {
  const head = document.createElement('div');
  head.className = 'vendor-runtime-head';
  head.innerHTML = `<div><b>${escapeHtml(title)}</b><span>${escapeHtml(subtitle)}</span></div><em>${escapeHtml(tag)}</em>`;
  root.appendChild(head);

  const stage = document.createElement('div');
  stage.className = 'vendor-runtime-stage';
  root.appendChild(stage);

  const loading = document.createElement('div');
  loading.className = 'vendor-runtime-loading';
  loading.textContent = '正在加载供应商端…';
  stage.appendChild(loading);

  const iframe = document.createElement('iframe');
  iframe.className = 'vendor-runtime-iframe';
  iframe.title = title;
  iframe.setAttribute('sandbox', sandbox);
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('loading', 'lazy');
  iframe.setAttribute('allow', 'fullscreen; encrypted-media; picture-in-picture');
  iframe.src = buildSrc(url, page);

  let settled = false;
  const onError = () => {
    if (settled) return;
    settled = true;
    loading.remove();
    renderError(stage, '供应商端加载失败', originOf(url));
  };
  const onLoad = () => {
    if (settled) return;
    settled = true;
    loading.remove();
    iframe.classList.add('is-ready');
  };
  iframe.addEventListener('load', onLoad);
  iframe.addEventListener('error', onError);
  const timeout = setTimeout(() => { if (!settled) onError(); }, 20000);
  stage.appendChild(iframe);

  // 入站安全桥 (origin/action/payload 三重校验在 vendor-bridge 内)
  const bridgeConfig = { runtimeOrigin: targetOrigin, allowedOrigins };
  const handlers = buildHandlers(extraHandlers, context);
  const bridge = createVendorMessageListener(bridgeConfig, handlers);

  // 出站 send 闭包：targetOrigin 锁死，禁 *
  const send = (action, payload) => sendVendorMessage(iframe.contentWindow, bridgeConfig, action, payload);

  const cleanup = () => {
    clearTimeout(timeout);
    bridge.stop();
    iframe.removeEventListener('load', onLoad);
    iframe.removeEventListener('error', onError);
    root.innerHTML = '';
  };

  return { state: 'ready', cleanup, iframe, send, config };
}

// 默认入站 handlers：审计 + 派发 window 自定义事件，便于上层接入。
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
      postMessageAudit({ direction: 'outbound', action: 'sceneReady', siteCode: context.siteCode });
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
  root.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'vendor-runtime-state is-disabled';
  box.innerHTML = `<div class="vendor-state-ico">⊘</div><b>${escapeHtml(title)}</b><p>${escapeHtml(hint)}</p><small>平台回退到原生工作台布局</small>`;
  root.appendChild(box);
}

function renderForbidden(root, title, hint) {
  root.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'vendor-runtime-state is-error';
  box.innerHTML = `<div class="vendor-state-ico">⛔</div><b>${escapeHtml(title)}</b><p>${escapeHtml(hint)}</p><small>仅管理员 / studio 角色可访问供应商编辑端</small>`;
  root.appendChild(box);
}

function renderError(stage, title, hint) {
  const box = document.createElement('div');
  box.className = 'vendor-runtime-state is-error';
  box.innerHTML = `<div class="vendor-state-ico">⚠</div><b>${escapeHtml(title)}</b><p>${escapeHtml(hint)}</p><small>请检查供应商端地址与网络/跨域配置</small>`;
  stage.appendChild(box);
}

function disabledHint(config) {
  if (!config) return '未读取到三维编辑端配置。';
  if (config.__error) return `配置不可用 (${config.__error})。`;
  if (!config.enabled) return '三维编辑端嵌入未启用。';
  if (!config.runtimeUrl) return '已启用但运行端地址(runtimeUrl)未配置。';
  return '运行端地址无效，请检查 /editor/ 静态托管。';
}

function editorDisabledHint(editor) {
  if (!editor) return '未读取到编辑端配置。';
  if (editor.__error) return `编辑端配置不可用 (${editor.__error})。`;
  if (!editor.enabled) return '编辑端嵌入未启用。';
  if (!editor.editorUrl) return '已启用但编辑端地址(editorUrl)未配置。';
  if (!editor.editorOrigin) return '已启用但 editorOrigin 未配置 (postMessage targetOrigin)。';
  return '编辑端地址无效，请检查 /editor/ 静态托管。';
}

// --- 工具 ---------------------------------------------------------------
function buildSrc(runtimeUrl, page) {
  if (!page?.id) return runtimeUrl;
  const u = new URL(runtimeUrl, location.origin);
  try { u.searchParams.set(VENDOR_PAGE_PARAM, page.id); } catch { /* ignore */ }
  return u.toString();
}

function originOf(url) {
  try { return new URL(url, location.origin).origin; } catch { return ''; }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
