// 三区布局交互：左右栏折叠/展开、层级互斥高亮、专题图层多选、底部面板收起。
// 折叠后通过 onResize 回调更新画布尺寸，避免拉伸 (SPEC B5)。
export function initLayout({ onResize, onLevel, onLayerToggle } = {}) {
  const app = document.getElementById('app');

  document.querySelectorAll('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cls = btn.dataset.toggle === 'side-left' ? 'left-collapsed' : 'right-collapsed';
      app.classList.toggle(cls);
      setTimeout(() => onResize && onResize(), 200); // 等过渡结束再 resize
    });
  });

  document.querySelectorAll('[data-level]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-level]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      onLevel && onLevel(btn.dataset.level);
    });
  });

  document.querySelectorAll('[data-layer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.classList.toggle('active');
      onLayerToggle && onLayerToggle(btn.dataset.layer, btn.classList.contains('active'));
    });
  });

  const dock = document.getElementById('dock');
  const dockToggle = document.getElementById('dock-toggle');
  dockToggle?.addEventListener('click', () => {
    dock.classList.toggle('collapsed');
    dockToggle.textContent = dock.classList.contains('collapsed') ? '展开' : '收起';
  });
}
