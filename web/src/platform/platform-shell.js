import { PAGE_REGISTRY, PLATFORM_MENU, ROLE_DEFAULT_PAGE, ROLE_DENSITY } from './platform-config.js';
import { renderPlatformLayout } from './layout-renderer.js';
import { renderVendorRuntime, renderVendorEditor } from './vendor-iframe.js';
import { locateAsset, openStation, switchSite } from './vendor-bridge.js';
import { fetchVendorBindings } from '../data/data-client.js';

export function initPlatformShell({ onNavigate, context = {} } = {}) {
  const nav = document.getElementById('platform-module-nav');
  const stage = document.getElementById('stage');
  const workspace = ensureWorkspace(stage);
  const role = context.userRole || 'VIEWER';
  let activePageId = ROLE_DEFAULT_PAGE[role] || 'cockpit';
  let vendorCleanup = null; // 当前页若挂载了供应商 iframe，保存其清理句柄
  let vendorSend = null;    // 当前活动供应商 iframe 的出站 send 闭包 (无活动 iframe 时为 null)

  const visibleMenu = PLATFORM_MENU.filter((item) => isVisibleToRole(item, role));

  if (nav) {
    nav.innerHTML = groupedMenuHtml(visibleMenu);
    nav.addEventListener('click', (event) => {
      const button = event.target.closest('[data-page-id]');
      if (!button) return;
      setActivePage(button.dataset.pageId);
    });
  }

  // 统一的中区渲染：
  //   native-3d     → 隐藏 workspace
  //   vendor-runtime→ 启用则嵌运行端 iframe，未启用回退 layout
  //   vendor-editor → 严格门禁通过则嵌编辑端 iframe，否则 disabled/forbidden
  //   layout        → 现有 layout 骨架
  async function renderWorkspaceFor(page) {
    if (vendorCleanup) { try { vendorCleanup(); } catch { /* ignore */ } vendorCleanup = null; }
    vendorSend = null;

    if (page.mode === 'native-3d') {
      workspace.hidden = true;
      stage?.classList.remove('platform-workspace-open');
      return;
    }

    workspace.hidden = false;
    stage?.classList.add('platform-workspace-open');

    if (page.mode === 'vendor-runtime') {
      const result = await renderVendorRuntime(workspace, { page, context });
      if (result?.state === 'ready') { vendorCleanup = result.cleanup; vendorSend = result.send; return; }
      // disabled | error → 回退 layout skeleton
    } else if (page.mode === 'vendor-editor') {
      const result = await renderVendorEditor(workspace, { page, context });
      if (result?.state === 'ready') { vendorCleanup = result.cleanup; vendorSend = result.send; return; }
      // disabled | forbidden | error → 已在容器内显示对应空态，不回退 layout
      return;
    }

    await renderPlatformLayout(workspace, page, { navigate: setActivePage, density: ROLE_DENSITY[role] || 'full', ...context });
  }

  async function setActivePage(pageId) {
    const page = PAGE_REGISTRY[pageId] || PAGE_REGISTRY['twin-3d'];
    activePageId = page.id;
    nav?.querySelectorAll('[data-page-id]').forEach((button) => {
      button.classList.toggle('active', button.dataset.pageId === activePageId);
    });
    await renderWorkspaceFor(page);
    onNavigate?.(page);
  }

  setActivePage(activePageId);

  async function refresh() {
    await renderWorkspaceFor(PAGE_REGISTRY[activePageId] || PAGE_REGISTRY['twin-3d']);
  }

  // Phase B: 平台 → 供应商运行端 双向联动 API (无活动 iframe / 无绑定时安全 no-op)
  //   locateAsset({assetCode, siteCode}) → 解析绑定后向 iframe 发 locateAsset；未绑定返回 reason:'no-binding'
  //   openStation({stationCode, siteCode}) / switchSite({siteCode}) → 直接发送 (无需绑定)
  const vendorBridge = {
    isReady: () => !!vendorSend,
    async locateAsset({ assetCode, siteCode } = {}) {
      if (!vendorSend) return { sent: false, reason: 'no-active-vendor-runtime' };
      let binding = null;
      try {
        const r = await fetchVendorBindings({ siteCode: siteCode || '', assetCode: assetCode || '' });
        binding = (r.items || [])[0] || null;
      } catch { binding = null; }
      if (!binding) return { sent: false, reason: 'no-binding' };
      const sent = locateAsset(vendorSend, {
        assetCode,
        siteCode: binding.site_code || siteCode,
        vendorElementId: binding.vendor_element_id,
        vendorProjectId: binding.vendor_project_id,
      });
      return { sent, reason: sent ? 'sent' : 'rejected', binding };
    },
    openStation({ stationCode, assetCode, siteCode, vendorElementId } = {}) {
      if (!vendorSend) return { sent: false, reason: 'no-active-vendor-runtime' };
      const sent = openStation(vendorSend, { stationCode, assetCode, siteCode, vendorElementId });
      return { sent, reason: sent ? 'sent' : 'rejected' };
    },
    switchSite({ siteCode, vendorProjectId } = {}) {
      if (!vendorSend) return { sent: false, reason: 'no-active-vendor-runtime' };
      const sent = switchSite(vendorSend, { siteCode, vendorProjectId });
      return { sent, reason: sent ? 'sent' : 'rejected' };
    },
  };

  return {
    setActivePage,
    refresh,
    hideWorkspace: () => setActivePage('twin-3d'),
    getActivePage: () => PAGE_REGISTRY[activePageId],
    vendorBridge,
  };
}

function isVisibleToRole(item, role) {
  if (!item.roles) return true;
  return item.roles.includes(role);
}

function ensureWorkspace(stage) {
  let workspace = document.getElementById('platform-workspace');
  if (!workspace) {
    workspace = document.createElement('div');
    workspace.id = 'platform-workspace';
    workspace.className = 'platform-workspace';
    workspace.hidden = true;
    stage?.appendChild(workspace);
  }
  return workspace;
}

function groupedMenuHtml(menu) {
  const groups = [];
  menu.forEach((item) => {
    let group = groups.find((entry) => entry.name === item.group);
    if (!group) {
      group = { name: item.group, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  });

  return groups.map((group) => `
    <div class="platform-menu-group">
      <span>${escapeHtml(group.name)}</span>
      ${group.items.map((item) => `
        <button type="button" data-page-id="${escapeHtml(item.id)}">
          <b>${escapeHtml(item.name)}</b>
          <em>${escapeHtml(item.code)}</em>
        </button>
      `).join('')}
    </div>
  `).join('');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
