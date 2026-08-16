import { PAGE_REGISTRY, PLATFORM_MENU, ROLE_DEFAULT_PAGE, ROLE_DENSITY } from './platform-config.js';
import { renderPlatformLayout } from './layout-renderer.js';

export function initPlatformShell({ onNavigate, context = {} } = {}) {
  const nav = document.getElementById('platform-module-nav');
  const stage = document.getElementById('stage');
  const workspace = ensureWorkspace(stage);
  const role = context.userRole || 'VIEWER';
  let activePageId = ROLE_DEFAULT_PAGE[role] || 'cockpit';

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
  //   native-3d → 隐藏 workspace，显示本项目 Three.js 三维运行台
  //   layout    → 现有卡片工作台骨架
  async function renderWorkspaceFor(page) {
    if (page.mode === 'native-3d') {
      workspace.hidden = true;
      stage?.classList.remove('platform-workspace-open');
      return;
    }

    workspace.hidden = false;
    stage?.classList.add('platform-workspace-open');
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

  return {
    setActivePage,
    refresh,
    hideWorkspace: () => setActivePage('twin-3d'),
    getActivePage: () => PAGE_REGISTRY[activePageId],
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
