// 统一弹窗原语：平台卡片弹窗 与 应用业务弹窗 共用此 <dialog> 工厂。
// card-registry.js 与 main.js 均从此 import，消除重复手搓 dialog。
// 注意：本模块只负责"弹窗渲染"，不承载任何业务状态（鉴权/审批等逻辑留在调用方）。

export function showPlatformModal({ title, bodyHtml, onConfirm, confirmText = '确定', width = 'min(520px,90vw)' }) {
  const modal = document.createElement('dialog');
  modal.innerHTML = `
    <form method="dialog" style="padding:0;width:${width};max-height:80vh;overflow:auto;background:#0b0c0f;color:#e2e8f0;border:1px solid #1f2937;border-radius:12px;">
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

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]));
}
