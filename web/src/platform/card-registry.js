import { resolveCardBinding } from './data-bindings.js';
import { createExportJob, createCustomDashboard, updateRolePermission } from '../data/data-client.js';
import { renderScenePreview } from './scene-preview.js';

export async function renderCard(card, context = {}) {
  const data = await resolveCardBinding(card, context);
  const el = document.createElement('section');
  el.className = `platform-card platform-card-${card.type}`;
  el.dataset.cardId = card.id;
  el.dataset.cardType = card.type;
  applyGrid(el, card.grid);

  const title = escapeHtml(data.title);
  const sub = escapeHtml(data.sub);
  const errNote = data.error ? `<small class="platform-card-error">数据加载失败: ${escapeHtml(data.error)}</small>` : '';

  if (card.type === 'line') {
    el.innerHTML = `<header><h4>${title}</h4><span>${escapeHtml(data.updatedAt)}</span></header>${sparkline(data.series)}<p>${sub}</p>${errNote}`;
  } else if (card.type === 'table') {
    el.innerHTML = `<header><h4>${title}</h4><span>table</span></header>${table(data.cols, data.items)}<p>${sub}</p>${errNote}`;
  } else if (card.type === 'list' || card.type === 'timeline') {
    el.innerHTML = `<header><h4>${title}</h4><span>${card.type}</span></header>${list(data.items, card.type)}<p>${sub}</p>${errNote}`;
    if (card.id === 'video-cameras') {
      el.addEventListener('click', () => window.__openVideoWall?.());
    }
  } else if (card.type === 'scene') {
    el.innerHTML = `<header><h4>${title}</h4><span>3D</span></header><div class="platform-scene-card"><div class="platform-scene-canvas"></div><div class="platform-scene-overlay"><b>${escapeHtml(data.value)}</b><small>${sub}</small></div></div>${errNote}`;
    const canvasWrap = el.querySelector('.platform-scene-canvas');
    if (canvasWrap) renderScenePreview(canvasWrap, context.site, context.scene);
    el.addEventListener('click', () => context.navigate?.('twin-3d'));
    if (card.id === 'inspection-route') {
      el.addEventListener('click', () => {
        context.navigate?.('twin-3d');
        if (card.config?.route?.checkpoints?.length) {
          window.__twinFocusRoute?.(card.config.route);
        }
      });
    }
  } else if (card.type === 'bigscreenScene') {
    el.innerHTML = `<header><h4>${title}</h4><span>大屏 3D</span></header><div class="platform-bigscreen-scene-card"><div class="platform-scene-canvas"></div><div class="platform-scene-overlay"><b>${escapeHtml(data.value)}</b><small>${sub}</small></div></div>${errNote}`;
    const canvasWrap = el.querySelector('.platform-scene-canvas');
    if (canvasWrap) renderScenePreview(canvasWrap, context.site, context.scene);
    el.addEventListener('click', () => context.navigate?.('twin-3d'));
  } else if (card.type === 'stationLink') {
    el.innerHTML = `<header><h4>${title}</h4><span>drill</span></header><div class="platform-station-links">${data.items.map((item) => `<button type="button">${escapeHtml(item)}</button>`).join('')}</div><p>${sub}</p>${errNote}`;
  } else if (card.type === 'assetDetail') {
    const itemsHtml = (data.items || []).map((it) => `<dd>${escapeHtml(it)}</dd>`).join('');
    el.innerHTML = `<header><h4>${title}</h4><span>asset</span></header><dl class="platform-asset-dl"><dt>对象</dt><dd>${escapeHtml(card.config?.assetCode || context.assetCode || 'AUTO')}</dd><dt>状态</dt><dd>${escapeHtml(data.value)}</dd>${itemsHtml ? `<dt>量测</dt>${itemsHtml}` : ''}</dl><p>${sub}</p>${errNote}`;
  } else if (card.type === 'gauge') {
    el.innerHTML = `<header><h4>${title}</h4><span>gauge</span></header>${gauge(data.value)}<p>${sub}</p>${errNote}`;
  } else if (card.type === 'kanban') {
    el.innerHTML = `<header><h4>${title}</h4><span>kanban</span></header>${kanban(data.cols, data.items)}<p>${sub}</p>${errNote}`;
  } else if (card.type === 'ticker') {
    el.innerHTML = `<header><h4>${title}</h4><span>ticker</span></header>${ticker(data.items)}<p>${sub}</p>${errNote}`;
  } else if (card.type === 'miniMap') {
    el.innerHTML = `<header><h4>${title}</h4><span>map</span></header><div class="platform-minimap-card"><b>${escapeHtml(data.value)}</b><small>${sub}</small></div>${errNote}`;
  } else if (card.type === 'docList') {
    el.innerHTML = `<header><h4>${title}</h4><span>docs</span></header>${docList(data.items)}<p>${sub}</p>${errNote}`;
  } else if (card.type === 'heatmap') {
    el.innerHTML = `<header><h4>${title}</h4><span>heatmap</span></header><div class="platform-heatmap-card"><b>${escapeHtml(data.value)}</b><small>${sub}</small></div>${errNote}`;
  } else {
    el.innerHTML = `<header><h4>${title}</h4><span>${escapeHtml(card.type)}</span></header><strong class="platform-kpi">${escapeHtml(data.value)}</strong><p>${sub}</p>${errNote}`;
  }

  // 通用点击行为：参观漫游
  if (card.id === 'cockpit-tour') {
    el.addEventListener('click', () => window.__startCampusTour?.());
  }
  if (card.id === 'network-xray') {
    el.addEventListener('click', () => window.__toggleXray?.());
  }

  // 数据导出：点击卡片任意位置弹出新建导出任务
  if (card.id === 'report-export') {
    el.style.cursor = 'pointer';
    el.addEventListener('click', () => openExportModal(context));
  }

  // 自定义看板：点击弹出新建看板
  if (card.id === 'analytics-dashboards') {
    el.style.cursor = 'pointer';
    el.addEventListener('click', () => openDashboardModal(context));
  }

  // RBAC 权限矩阵：点击打开交互矩阵
  if (card.id === 'admin-roles') {
    el.style.cursor = 'pointer';
    el.addEventListener('click', () => openRbacModal(context));
  }

  return el;
}

function applyGrid(el, grid = {}) {
  el.style.gridColumn = `${(grid.x || 0) + 1} / span ${grid.w || 4}`;
  el.style.gridRow = `${(grid.y || 0) + 1} / span ${grid.h || 4}`;
}

function sparkline(series) {
  const labels = (series || []).map(escapeHtml).join(' / ');
  return `<div class="platform-spark"><svg viewBox="0 0 120 42" aria-hidden="true"><path d="M2 34 L18 28 L34 30 L50 18 L66 10 L82 18 L98 13 L118 22" /></svg><span>${labels}</span></div>`;
}

function table(cols, rows = []) {
  const heads = (cols || ['对象', '指标', '状态']).map((col) => `<th>${escapeHtml(col)}</th>`).join('');
  const bodyRows = (rows || []).slice(0, 6).map((row) => {
    const cells = Array.isArray(row) ? row : (cols || []).map((c) => row[c] ?? '--');
    return `<tr>${cells.map((v) => `<td>${escapeHtml(v)}</td>`).join('')}</tr>`;
  }).join('');
  return `<table class="platform-table"><thead><tr>${heads}</tr></thead><tbody>${bodyRows || '<tr><td colspan="3">暂无数据</td></tr>'}</tbody></table>`;
}

function list(items, type) {
  return `<ul class="platform-list ${type}">${(items || []).slice(0, 8).map((item) => `<li><span>${escapeHtml(item)}</span><b>${type === 'timeline' ? '已记录' : '在线'}</b></li>`).join('')}</ul>`;
}

function gauge(value) {
  const num = parseFloat(value) || 0;
  const pct = Math.min(100, Math.max(0, num));
  const color = pct >= 90 ? 'var(--good)' : pct >= 70 ? 'var(--warn)' : 'var(--bad)';
  return `
    <div class="platform-gauge">
      <svg viewBox="0 0 100 60" aria-hidden="true">
        <path d="M10 55 A 40 40 0 0 1 90 55" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="10" stroke-linecap="round"/>
        <path d="M10 55 A 40 40 0 0 1 ${10 + 80 * (pct / 100)} 55" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round"/>
      </svg>
      <b>${escapeHtml(value)}</b>
    </div>`;
}

function kanban(cols, items) {
  const columns = cols || ['待办', '进行中', '已完成'];
  const tasks = items || [];
  return `<div class="platform-kanban">${columns.map((col) => {
    const colTasks = tasks.filter((t) => t && t.column === col).slice(0, 5);
    return `<div class="platform-kanban-col"><h6>${escapeHtml(col)}</h6>${colTasks.map((t) => `<div class="platform-kanban-card">${escapeHtml((t.tasks || []).join(' · '))}</div>`).join('') || '<div class="platform-kanban-empty">—</div>'}</div>`;
  }).join('')}</div>`;
}

function ticker(items) {
  const text = (items || []).slice(0, 12).map(escapeHtml).join('　|　');
  return `<div class="platform-ticker"><div class="platform-ticker-track">${text || '暂无滚动消息'}</div></div>`;
}

function docList(items) {
  return `<ul class="platform-doc-list">${(items || []).slice(0, 6).map((item) => `<li>📄 ${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]));
}

function showPlatformModal({ title, bodyHtml, onConfirm, confirmText = '确定' }) {
  const modal = document.createElement('dialog');
  modal.innerHTML = `
    <form method="dialog" style="padding:0;width:min(520px,90vw);max-height:80vh;overflow:auto;background:#0b0c0f;color:#e2e8f0;border:1px solid #1f2937;border-radius:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid #1f2937;">
        <strong>${escapeHtml(title)}</strong>
        <button value="cancel" class="modal-close-btn" type="button" style="background:transparent;color:#e2e8f0;border:none;cursor:pointer;">✕</button>
      </div>
      <div style="padding:16px;">${bodyHtml}</div>
      <div style="padding:12px 16px;border-top:1px solid #1f2937;display:flex;justify-content:flex-end;gap:8px;">
        <button value="cancel" type="button" class="modal-cancel-btn" style="padding:6px 12px;border:1px solid #374151;border-radius:6px;background:transparent;color:#e2e8f0;cursor:pointer;">取消</button>
        <button value="default" type="submit" style="padding:6px 12px;border:1px solid var(--accent);border-radius:6px;background:linear-gradient(135deg,rgba(229,231,235,.4),rgba(229,231,235,.18));color:#fff;cursor:pointer;">${escapeHtml(confirmText)}</button>
      </div>
    </form>
  `;
  document.body.appendChild(modal);
  modal.showModal();
  const close = () => { modal.close(); modal.remove(); };
  modal.querySelector('.modal-close-btn').onclick = close;
  modal.querySelector('.modal-cancel-btn').onclick = close;
  modal.addEventListener('close', () => {
    if (modal.returnValue === 'default' && onConfirm) onConfirm();
    modal.remove();
  });
  return modal;
}

function openExportModal(context) {
  const siteCode = context?.siteCode || 'SITE-EAST-01';
  showPlatformModal({
    title: '新建数据导出任务',
    bodyHtml: `
      <label style="display:grid;gap:6px;font-size:13px;">
        报表名称
        <input id="exp-name" value="生产运行日报" style="padding:6px 8px;border:1px solid #374151;border-radius:6px;background:#111;color:#e2e8f0;">
      </label>
      <label style="display:grid;gap:6px;font-size:13px;margin-top:10px;">
        时间范围
        <input id="exp-range" value="近 7 天" style="padding:6px 8px;border:1px solid #374151;border-radius:6px;background:#111;color:#e2e8f0;">
      </label>
      <label style="display:grid;gap:6px;font-size:13px;margin-top:10px;">
        格式
        <select id="exp-format" style="padding:6px 8px;border:1px solid #374151;border-radius:6px;background:#111;color:#e2e8f0;"><option>CSV</option><option>Excel</option><option>PDF</option></select>
      </label>
    `,
    confirmText: '创建导出',
    onConfirm: async () => {
      try {
        const name = document.getElementById('exp-name').value || '未命名';
        const range = document.getElementById('exp-range').value;
        const format = document.getElementById('exp-format').value;
        await createExportJob({ siteCode, name, range, format, status: 'PENDING' });
        window.__showToast?.('导出任务已创建');
      } catch (e) {
        window.__showToast?.(`导出创建失败: ${e.message}`, 'danger');
      }
    },
  });
}

function openDashboardModal(context) {
  const siteCode = context?.siteCode || 'SITE-EAST-01';
  showPlatformModal({
    title: '新建自定义看板',
    bodyHtml: `
      <label style="display:grid;gap:6px;font-size:13px;">
        看板名称
        <input id="dash-name" value="我的驾驶舱" style="padding:6px 8px;border:1px solid #374151;border-radius:6px;background:#111;color:#e2e8f0;">
      </label>
      <label style="display:grid;gap:6px;font-size:13px;margin-top:10px;">
        组件数量
        <input id="dash-widgets" type="number" value="4" style="padding:6px 8px;border:1px solid #374151;border-radius:6px;background:#111;color:#e2e8f0;">
      </label>
    `,
    confirmText: '创建看板',
    onConfirm: async () => {
      try {
        const name = document.getElementById('dash-name').value || '未命名';
        const widgets = Number(document.getElementById('dash-widgets').value) || 0;
        await createCustomDashboard({ siteCode, name, widgets, layout: 'grid' });
        window.__showToast?.('自定义看板已创建');
      } catch (e) {
        window.__showToast?.(`看板创建失败: ${e.message}`, 'danger');
      }
    },
  });
}

function openRbacModal(context) {
  const modules = ['总览', '三维', '工艺', '设备', '工单', '管网', '报警', '视频', '安全', '巡检', '能耗', '报表', '设置'];
  const roles = ['SUPER_ADMIN', 'ADMIN', 'OPERATOR', 'VIEWER'];
  let html = `<table class="platform-rbac-table"><thead><tr><th>模块</th>${roles.map((r) => `<th>${r}</th>`).join('')}</tr></thead><tbody>`;
  modules.forEach((m) => {
    html += `<tr><td>${escapeHtml(m)}</td>${roles.map((r) => `<td><label><input type="checkbox" data-role="${r}" data-module="${m}" ${r !== 'VIEWER' ? 'checked' : ''}> 读写</label></td>`).join('')}</tr>`;
  });
  html += '</tbody></table>';
  showPlatformModal({
    title: '角色权限矩阵（演示）',
    bodyHtml: html,
    confirmText: '保存矩阵',
    onConfirm: async () => {
      try {
        const checks = document.querySelectorAll('.platform-rbac-table input[type="checkbox"]:checked');
        const payload = Array.from(checks).map((cb) => ({ role: cb.dataset.role, module: cb.dataset.module, can_read: true, can_write: true }));
        await Promise.all(payload.map((p, i) => updateRolePermission(`rp-${i}`, p)));
        window.__showToast?.('权限矩阵已保存（演示）');
      } catch (e) {
        window.__showToast?.(`保存失败: ${e.message}`, 'danger');
      }
    },
  });
}
