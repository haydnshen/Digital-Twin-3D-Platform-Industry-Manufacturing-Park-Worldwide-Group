// 数据与模型上传入口 (SPEC B4)。三类入口：
//   ① 资产树 CSV/Excel —— 读表头做"自动语义匹配"(列名→标准字段)，未识别列归入 parameters
//   ② CAD 平面图 —— 楼层/园区底图参照(本阶段仅接收登记)
//   ③ 三维模型 BIM/Revit/通用 —— 槽位绑定替换(本阶段仅入口)
// 真正的解析/轻量化/入库由后端与后续阶段实现，这里完成"窗口入口 + 语义匹配预览"。

// 标准资产字段的别名词典 (自动语义匹配)
const FIELD_ALIASES = {
  site_code: ['site_code', 'sitecode', '基地', '基地编码', '站点', 'site'],
  parent_code: ['parent_code', 'parentcode', '上级', '父级', '上级编码', 'parent'],
  asset_code: ['asset_code', 'assetcode', '资产编码', '设备编码', '设备编号', '编码', '编号', 'code', 'id'],
  name: ['name', '名称', '资产名称', '设备名称'],
  asset_type: ['asset_type', 'assettype', '类型', '资产类型', '设备类型', 'type'],
  level_code: ['level_code', 'level', '层级', '级别'],
  location: ['location', '位置', '安装位置', '地点'],
  model_ref: ['model_ref', 'modelref', '模型', '模型引用'],
};
const FIELD_CN = {
  site_code: '基地', parent_code: '上级', asset_code: '资产编码', name: '名称',
  asset_type: '类型', level_code: '层级', location: '位置', model_ref: '模型引用',
};

function matchField(header) {
  const h = String(header).trim().toLowerCase();
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    if (aliases.some((a) => a.toLowerCase() === h)) return field;
  }
  return null; // 未识别 → 归入 parameters(自定义保留)
}

function parseHeaderRow(text) {
  const firstLine = String(text).split(/\r?\n/)[0] || '';
  return firstLine.split(',').map((s) => s.replace(/^"|"$/g, '').trim()).filter(Boolean);
}

export function initUploadEntry() {
  const openBtn = document.getElementById('open-upload');
  const modal = document.getElementById('upload-modal');
  if (!openBtn || !modal) return;
  const closeBtn = modal.querySelector('#upload-close');

  openBtn.addEventListener('click', () => { modal.hidden = false; });
  closeBtn.addEventListener('click', () => { modal.hidden = true; });
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });

  // ① 资产树 CSV/Excel + 自动语义匹配
  const assetsInput = modal.querySelector('#up-assets');
  const stAssets = modal.querySelector('#st-assets');
  const semanticMap = modal.querySelector('#semantic-map');
  assetsInput.addEventListener('change', () => {
    const f = assetsInput.files?.[0];
    if (!f) return;
    const isCsv = /\.csv$/i.test(f.name);
    stAssets.innerHTML = `已接收 <b>${f.name}</b>（${(f.size / 1024).toFixed(0)} KB）。`
      + (isCsv ? '正在自动识别字段…' : 'Excel 将交由后端解析为资产树。');
    if (!isCsv) { semanticMap.hidden = true; return; }

    const reader = new FileReader();
    reader.onload = () => {
      const headers = parseHeaderRow(String(reader.result || ''));
      if (!headers.length) { stAssets.textContent = '未识别到表头'; return; }
      const rows = headers.map((h) => {
        const field = matchField(h);
        return field
          ? `<div class="map-row"><span>${h}</span><b class="ok">→ ${FIELD_CN[field]} (${field})</b></div>`
          : `<div class="map-row"><span>${h}</span><b class="extra">→ 自定义参数(parameters)</b></div>`;
      }).join('');
      const matched = headers.filter((h) => matchField(h)).length;
      semanticMap.innerHTML = `<div class="map-title">自动语义匹配：${matched}/${headers.length} 列识别为标准字段，其余归入 parameters</div>${rows}`;
      semanticMap.hidden = false;
      stAssets.innerHTML = `已识别 <b>${f.name}</b>，确认映射后提交后端导入(POST /api/assets/import/csv)。`;
    };
    reader.readAsText(f, 'utf-8');
  });

  // ② CAD 平面图
  const cadInput = modal.querySelector('#up-cad');
  const stCad = modal.querySelector('#st-cad');
  cadInput.addEventListener('change', () => {
    const f = cadInput.files?.[0];
    if (!f) return;
    const ext = (f.name.split('.').pop() || '').toUpperCase();
    stCad.innerHTML = `已接收 <b>${f.name}</b>（${ext}，${(f.size / 1024).toFixed(0)} KB）。作为楼层/园区底图参照，后续可对齐到场景坐标。`;
  });

  // ③ 三维模型
  const modelInput = modal.querySelector('#up-model');
  const slotInput = modal.querySelector('#up-slot');
  const stModel = modal.querySelector('#st-model');
  modelInput.addEventListener('change', () => {
    const f = modelInput.files?.[0];
    if (!f) return;
    const ext = (f.name.split('.').pop() || '').toUpperCase();
    const slot = slotInput.value.trim() || '(按文件名约定)';
    const native = /SLDPRT|SLDASM/.test(ext);
    stModel.innerHTML = native
      ? `已接收 <b>${f.name}</b>。SolidWorks 原生格式不可直接解析，请先导出 STEP/glTF。`
      : `已接收 <b>${f.name}</b>（${ext}，${(f.size / 1024).toFixed(0)} KB）。目标槽位 <b>${slot}</b>，`
        + `待轻量化(→glTF)与单位/朝向/原点归一化后绑定替换占位体。`;
  });
}
