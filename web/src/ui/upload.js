// 模型迭代上传入口 (SPEC B4)：本阶段仅"窗口入口"——接收 BIM/CAD/glTF 文件，
// 展示已接收状态与目标槽位，真正的轻量化转换与槽位绑定替换留后续阶段实现。
const ACCEPT = '.ifc,.step,.stp,.glb,.gltf,.obj,.stl,.sldprt,.sldasm';

export function initUploadEntry() {
  const openBtn = document.getElementById('open-upload');
  const modal = document.getElementById('upload-modal');
  if (!openBtn || !modal) return;
  const fileInput = modal.querySelector('#upload-file');
  const slotInput = modal.querySelector('#upload-slot');
  const status = modal.querySelector('#upload-status');
  const closeBtn = modal.querySelector('#upload-close');

  const open = () => { modal.hidden = false; };
  const close = () => { modal.hidden = true; };
  openBtn.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

  fileInput.setAttribute('accept', ACCEPT);
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    const ext = (f.name.split('.').pop() || '').toUpperCase();
    const slot = slotInput.value.trim() || '(未指定，默认按文件名约定)';
    const native = /SLDPRT|SLDASM/.test(ext);
    status.innerHTML = native
      ? `已接收 <b>${f.name}</b>（${(f.size / 1024).toFixed(0)} KB）。<br>SolidWorks 原生格式不可直接解析，请先导出 STEP/glTF 再上传。`
      : `已接收 <b>${f.name}</b>（${(f.size / 1024).toFixed(0)} KB）。<br>目标槽位：<b>${slot}</b><br>待轻量化转换(→glTF)与单位/朝向/原点归一化后，绑定到该槽位替换占位体。`;
  });
}
