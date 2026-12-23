// 统一弹窗：点遮罩 / × / Esc 关闭。
const stack = [];

export function openModal({ title, html, wide = false, className = '', canClose, onClose }) {
  const el = document.createElement('div');
  el.className = 'modal';
  el.innerHTML = `<div class="modal-card ${wide ? 'wide' : ''} ${className}" role="dialog" aria-modal="true">
    <header><h3></h3><button type="button" class="modal-close" aria-label="关闭">×</button></header>
    <div class="modal-body"></div>
  </div>`;
  el.querySelector('h3').textContent = title;
  const body = el.querySelector('.modal-body');
  body.innerHTML = html;
  function close() {
    const i = stack.indexOf(close);
    if (i < 0 || (canClose && !canClose())) return;
    stack.splice(i, 1);
    el.remove();
    onClose?.();
  }
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('.modal-close')) close(); });
  document.body.appendChild(el);
  stack.push(close);
  return { el, body, close };
}

// 供 Esc 处理：有弹窗则先关弹窗
export function closeTopModal() {
  const close = stack[stack.length - 1];
  close?.();
  return !!close;
}
