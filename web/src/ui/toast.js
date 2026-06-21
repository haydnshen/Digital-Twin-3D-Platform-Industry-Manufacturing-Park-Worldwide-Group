// 全局轻量 Toast，用于层级/专题/操作反馈
let toastEl = null;
let hideTimer = null;

export function showToast(message, { duration = 2200, type = 'info' } = {}) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'global-toast';
    toastEl.style.cssText = `
      position: fixed; top: 12px; left: 50%; transform: translateX(-50%) translateY(-8px);
      z-index: 100; padding: 8px 16px; border-radius: 999px; font-size: 13px;
      background: rgba(20,22,27,.92); color: #e2e8f0; border: 1px solid rgba(255,255,255,.12);
      box-shadow: 0 10px 28px rgba(0,0,0,.35); backdrop-filter: blur(10px);
      opacity: 0; pointer-events: none; transition: opacity .2s ease, transform .2s ease;
    `;
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = message;
  toastEl.style.borderColor = type === 'warn' ? 'rgba(245,158,11,.5)' : (type === 'danger' ? 'rgba(244,63,94,.5)' : 'rgba(255,255,255,.12)');
  requestAnimationFrame(() => {
    toastEl.style.opacity = '1';
    toastEl.style.transform = 'translateX(-50%) translateY(0)';
  });
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    toastEl.style.opacity = '0';
    toastEl.style.transform = 'translateX(-50%) translateY(-8px)';
  }, duration);
}
