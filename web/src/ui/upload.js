// 数据与模型上传入口 (SPEC B4)。三类，各含确认按钮：
//   ① 资产树 CSV/Excel —— 选文件→自动语义匹配预览；确认→回调生成白模(onAssetTree)
//   ② CAD 平面图 —— 图片确认→作为地面底图(onCadImage)
//   ③ 三维模型 —— 确认→提交转换登记(onModel，本阶段仅登记)

const FIELD_ALIASES = {
  site_code: ['site_code', 'sitecode', '基地', '基地编码', '站点', 'site'],
  parent_code: ['parent_code', 'parentcode', '上级', '父级', '上级编码', 'parent'],
  asset_code: ['asset_code', 'assetcode', '资产编码', '设备编码', '设备编号', '编码', '编号', 'code', 'id'],
  name: ['name', '名称', '资产名称', '设备名称'],
  asset_type: ['asset_type', 'assettype', '类型', '资产类型', '设备类型', 'type'],
  level_code: ['level_code', 'level', '层级', '级别', 'default_level'],
  location: ['location', '位置', '安装位置', '地点'],
  model_ref: ['model_ref', 'modelref', '模型', '模型引用'],
};
const FIELD_CN = {
  site_code: '基地', parent_code: '上级', asset_code: '资产编码', name: '名称',
  asset_type: '类型', level_code: '层级', location: '位置', model_ref: '模型引用',
};
function matchField(header) {
  const h = String(header).trim().toLowerCase();
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) if (aliases.some((a) => a.toLowerCase() === h)) return field;
  return null;
}
function parseHeaderRow(text) {
  return (String(text).split(/\r?\n/)[0] || '').split(',').map((s) => s.replace(/^"|"$/g, '').trim()).filter(Boolean);
}
const readText = (file) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result || '')); r.readAsText(file, 'utf-8'); });

export const UPLOAD_HTML = `
  <div class="upload-cat">
    <h4>① 资产树（CSV / Excel）</h4>
    <input type="file" id="up-assets" accept=".csv,.xlsx,.xls" />
    <div class="semantic-map" id="semantic-map" hidden></div>
    <button class="primary-btn" type="button" id="confirm-assets">确认导入并生成白模</button>
    <div class="status" id="st-assets">选择资产台账，系统自动识别字段语义；确认后按资产树生成白模建筑与设备</div>
  </div>
  <div class="upload-cat">
    <h4>② CAD 平面图（楼层底图/厂房轮廓参照）</h4>
    <input type="file" id="up-cad" accept=".dxf,.dwg,.pdf,.png,.jpg,.jpeg,.svg" />
    <button class="primary-btn" type="button" id="confirm-cad">确认作为地面底图</button>
    <div class="status" id="st-cad">图片(PNG/JPG/SVG)可直接作为地面底图；DXF/DWG/PDF 需后端转换</div>
  </div>
  <div class="upload-cat">
    <h4>③ 三维模型（BIM/Revit/通用，槽位绑定替换）</h4>
    <input type="text" id="up-slot" placeholder="目标槽位 assetCode（可留空按文件名约定）" />
    <input type="file" id="up-model" accept=".ifc,.rvt,.step,.stp,.glb,.gltf,.obj,.stl,.sldprt,.sldasm" />
    <button class="primary-btn" type="button" id="confirm-model">确认提交转换</button>
    <div class="status" id="st-model">IFC/Revit/STEP/glTF → 轻量化 → 单位朝向归一化 → 槽位绑定替换</div>
  </div>`;

export function initUploadEntry(modal, { onAssetTree, onCadImage, onModel } = {}) {
  // ① 资产树
  const assetsInput = modal.querySelector('#up-assets');
  const stAssets = modal.querySelector('#st-assets');
  const semanticMap = modal.querySelector('#semantic-map');
  assetsInput.addEventListener('change', async () => {
    const f = assetsInput.files?.[0];
    if (!f) return;
    if (!/\.csv$/i.test(f.name)) { stAssets.innerHTML = `已选 <b>${f.name}</b>（Excel 将交后端解析，CSV 可前端即时生成白模）`; semanticMap.hidden = true; return; }
    const headers = parseHeaderRow(await readText(f));
    const matched = headers.filter((h) => matchField(h)).length;
    semanticMap.innerHTML = `<div class="map-title">自动语义匹配：${matched}/${headers.length} 列识别为标准字段</div>`
      + headers.map((h) => {
        const field = matchField(h);
        return field
          ? `<div class="map-row"><span>${h}</span><b class="ok">→ ${FIELD_CN[field]}</b></div>`
          : `<div class="map-row"><span>${h}</span><b class="extra">→ 自定义参数</b></div>`;
      }).join('');
    semanticMap.hidden = false;
    stAssets.innerHTML = `已识别 <b>${f.name}</b>，点击下方确认即可生成白模。`;
  });
  modal.querySelector('#confirm-assets').addEventListener('click', async () => {
    const f = assetsInput.files?.[0];
    if (!f) { stAssets.textContent = '请先选择资产树文件'; return; }
    if (!/\.csv$/i.test(f.name)) { stAssets.textContent = 'Excel 需后端解析，请先另存为 CSV 再上传'; return; }
    let counts = null;
    try {
      counts = onAssetTree ? await onAssetTree(await readText(f)) : null;
    } catch {
      stAssets.textContent = '生成失败，请稍后再试';
      return;
    }
    stAssets.innerHTML = counts
      ? `✅ 已按资产树生成：<b>${counts.buildings}</b> 栋白模建筑、<b>${counts.devices}</b> 台设备。可关闭窗口查看。`
      : '解析为空或字段无法识别（需含资产编码/名称/层级等列）';
  });

  // ② CAD 平面图
  const cadInput = modal.querySelector('#up-cad');
  const stCad = modal.querySelector('#st-cad');
  modal.querySelector('#confirm-cad').addEventListener('click', () => {
    const f = cadInput.files?.[0];
    if (!f) { stCad.textContent = '请先选择 CAD 文件'; return; }
    const ok = onCadImage ? onCadImage(f) : false;
    stCad.innerHTML = ok
      ? `✅ <b>${f.name}</b> 已作为地面底图叠加到场景。`
      : `已接收 <b>${f.name}</b>。DXF/DWG/PDF 暂需后端转换为底图/轮廓，图片格式可直接叠加。`;
  });

  // ③ 三维模型
  const modelInput = modal.querySelector('#up-model');
  const slotInput = modal.querySelector('#up-slot');
  const stModel = modal.querySelector('#st-model');
  modal.querySelector('#confirm-model').addEventListener('click', async () => {
    const f = modelInput.files?.[0];
    if (!f) { stModel.textContent = '请先选择模型文件'; return; }
    const ext = (f.name.split('.').pop() || '').toUpperCase();
    const slot = slotInput.value.trim() || '(按文件名约定)';
    if (/SLDPRT|SLDASM/.test(ext)) { stModel.innerHTML = `<b>${f.name}</b>：SolidWorks 原生格式不可直接解析，请先导出 STEP/glTF。`; return; }
    stModel.innerHTML = `正在上传 <b>${f.name}</b>...`;
    try {
      const result = onModel ? await onModel(f, slotInput.value.trim()) : null;
      const mv = result?.modelVersion;
      const status = mv?.status || 'SUBMITTED';
      const ref = mv?.file_uri || mv?.model_ref || '--';
      stModel.innerHTML = status === 'CONVERTED'
        ? `✅ 已上传并可直接引用：<b>${f.name}</b> → 目标槽位 <b>${slot}</b><br><small>${ref}</small>`
        : `✅ 已上传并进入转换队列：<b>${f.name}</b>（${ext}）→ 目标槽位 <b>${slot}</b><br><small>状态：${status} · 转换服务接入后自动生成轻量化模型</small>`;
    } catch (err) {
      stModel.innerHTML = `❌ 模型上传失败：${err.message}`;
    }
  });
}
