import { renderCard } from './card-registry.js';
import { DEFAULT_LAYOUTS } from './platform-config.js';

export async function renderPlatformLayout(container, page, context = {}) {
  const layout = DEFAULT_LAYOUTS[page.id] || DEFAULT_LAYOUTS.cockpit;
  container.innerHTML = '';

  const head = document.createElement('div');
  head.className = 'platform-page-head';
  head.innerHTML = `<div><b>${escapeHtml(page.title)}</b><span>${escapeHtml(page.description)}</span></div><em>${escapeHtml(page.code)} · ${escapeHtml(page.group)}</em>`;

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
