import { renderCard } from './card-registry.js';
import { DEFAULT_LAYOUTS } from './platform-config.js';

export async function renderPlatformLayout(container, page, context = {}) {
  const layout = DEFAULT_LAYOUTS[page.id] || DEFAULT_LAYOUTS.cockpit;
  // 清理旧卡片遗留的 WebGL 预览渲染器，避免上下文泄漏导致切换变慢 / 场景加载失败。
  container.querySelectorAll('.platform-scene-canvas').forEach((c) => {
    try { if (typeof c._previewCleanup === 'function') c._previewCleanup(); } catch { /* ignore */ }
  });
  container.innerHTML = '';

  const head = document.createElement('div');
  head.className = 'platform-page-head';
  head.innerHTML = `<i class="page-ico">${escapeHtml(page.icon || '')}</i><div><b>${escapeHtml(page.title)}</b><span>${escapeHtml(page.description)}</span></div>`;

  const grid = document.createElement('div');
  grid.className = 'platform-page-grid';
  grid.style.setProperty('--platform-grid-cols', String(layout.grid?.columns || 19));
  grid.style.setProperty('--platform-row-h', `${layout.grid?.rowHeight || 32}px`);

  const cards = layout.cards || [];
  const rendered = await Promise.all(cards.map((card) => renderCard(card, context)));
  rendered.forEach((el) => grid.appendChild(el));

  container.append(head, grid);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
