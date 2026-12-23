// 站房模型管理(仅管理员)：选文件 → 本机预览确认 → 上传并替换；随时可恢复历史版本或撤下。
// 预览在浏览器本地完成，打不开的文件不会被上传；上传失败时线上仍是原来的模型。
import { activateStationModel, fetchStationModels, uploadModelFile } from '../data/data-client.js';
import { esc } from '../data/format.js';
import { openModal } from './modal.js';
import { createStationModelPreview } from './station-model-preview.js';

const mb = (bytes) => (!bytes ? '' : bytes < 1048576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
const faces = (n) => (n < 10_000 ? `${n} 面` : `${(n / 10_000).toFixed(1)} 万面`);
const when = (iso) => new Date(iso).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

// 能显示但大概率交付有误的情况：只提醒，不拦截
function advice({ size, triangles }, bytes) {
  const max = Math.max(size.x, size.y, size.z);
  const tips = [];
  if (max > 300) tips.push('模型尺寸异常大，可能是用毫米导出的，请让设计院确认单位为米');
  if (max < 1) tips.push('模型尺寸不足 1 米，请让设计院确认单位为米');
  if (triangles > 200_000) tips.push('面数偏多，手机上可能卡顿，建议设计院减面到 12 万以内');
  if (bytes > 50 * 1048576) tips.push('文件偏大，访客打开会较慢，建议压缩到 15 MB 以内');
  return tips;
}

export function openStationModels({ site }) {
  let preview = null;
  let busy = false;
  const modal = openModal({
    title: '站房模型',
    wide: true,
    html: '<div data-view></div>',
    canClose: () => !busy || window.confirm('正在上传，关闭会中断本次上传（线上模型不受影响）。确定关闭吗？'),
    onClose: () => { preview?.dispose(); upload?.abort(); },
  });
  const view = modal.body.querySelector('[data-view]');
  let upload = null;
  let data = { items: [], maxBytes: 0 };

  function resetPreview() {
    preview?.dispose();
    preview = null;
  }

  async function showList(message = '') {
    resetPreview();
    view.innerHTML = '<p class="note">正在读取…</p>';
    try {
      data = await fetchStationModels(site.code);
    } catch (err) {
      view.innerHTML = `<p class="note">读取失败：${esc(err.message)}</p><button type="button" class="primary-btn" data-back>重试</button>`;
      return;
    }
    const rows = data.items.map((s) => {
      const current = s.versions.find((v) => v.current);
      const older = s.versions.filter((v) => !v.current);
      const state = s.available ? `使用中：${current ? `${current.fileName}${current.uploadedBy ? ` · ${when(current.createdAt)}` : ''}` : '已绑定模型'}` : '暂无模型，访客只看到数据';
      return `<section class="station-item" data-code="${esc(s.assetCode)}">
        <div class="row"><span>${esc(s.name)}<small>${esc(state)}</small></span>
          ${s.available ? '<button type="button" data-look>查看</button>' : ''}
          <label class="file-btn">${s.available ? '上传替换' : '上传模型'}<input type="file" accept=".glb" data-file aria-label="${esc(s.name)}：选择 .glb 文件" /></label></div>
        ${older.length || s.available ? `<details><summary>历史版本与撤下</summary><div class="rows">
          ${older.map((v) => `<div class="row"><span>${esc(v.fileName)}<small>${esc([when(v.createdAt), mb(v.size), v.uploadedBy].filter(Boolean).join(' · '))}</small></span><button type="button" data-restore="${esc(v.id)}">恢复此版本</button></div>`).join('')}
          ${s.available ? '<div class="row"><span>撤下当前模型<small>站房只显示数据，之后可从历史版本恢复</small></span><button type="button" data-restore="">撤下</button></div>' : ''}
        </div></details>` : ''}
      </section>`;
    }).join('');
    view.innerHTML = `<p class="note">选择设计院交付的 .glb 文件（单个不超过 ${Math.floor(data.maxBytes / 1048576)} MB）。会先让您预览，确认后才替换。</p>
      <div class="status" role="status">${esc(message)}</div>
      ${rows || `<p class="note">${esc(site.name)}没有可替换模型的站房。</p>`}`;
  }

  // 查看当前模型 / 预览待上传文件，共用一个画面
  async function showPreview(station, { file = null, ref = '' }) {
    resetPreview();
    view.innerHTML = `<p class="note"><b>${esc(station.name)}</b> · ${esc(file ? `待上传：${file.name}（${mb(file.size)}）` : '当前使用的模型')}</p>
      <div class="station-model large"></div>
      <div class="status" role="status">正在打开模型…</div>
      <progress max="100" value="0" hidden></progress>
      <div class="btn-row"><button type="button" data-back>返回</button>${file ? '<button type="button" class="primary-btn" data-confirm disabled>确认替换</button>' : ''}</div>`;
    const status = view.querySelector('.status');
    const confirm = view.querySelector('[data-confirm]');
    const url = file ? URL.createObjectURL(file) : ref;
    const own = createStationModelPreview(view.querySelector('.station-model'));
    preview = own;
    const info = await own.show(url);
    if (file) URL.revokeObjectURL(url);
    if (preview !== own) return; // 期间已返回或关闭
    if (!info) {
      status.textContent = file
        ? '这个文件打不开，没有上传，线上模型未改动。请让设计院重新导出 glTF 2.0 的 .glb（贴图内嵌）。'
        : '模型加载失败，请检查网络，或在历史版本里恢复其他版本。';
      return;
    }
    const { size, triangles } = info;
    const tips = file ? advice(info, file.size) : [];
    status.innerHTML = `尺寸 ${size.x.toFixed(1)} × ${size.z.toFixed(1)} × ${size.y.toFixed(1)} 米（长×宽×高），约 ${faces(triangles)}。`
      + tips.map((t) => `<br><b class="warn">提醒：${esc(t)}</b>`).join('')
      + (file ? '<br>请确认外观正常，且选对了站房。' : '');
    if (!confirm) return;
    confirm.disabled = false;
    confirm.addEventListener('click', async () => {
      const bar = view.querySelector('progress');
      const back = view.querySelector('[data-back]');
      confirm.disabled = true;
      back.disabled = true;
      bar.hidden = false;
      busy = true;
      upload = new AbortController();
      try {
        await uploadModelFile(file, {
          siteCode: site.code, assetCode: station.assetCode, modelType: 'station', signal: upload.signal,
          onProgress: (ratio) => {
            bar.value = ratio * 100;
            status.textContent = ratio < 1 ? `正在上传 ${Math.round(ratio * 100)}%，请不要关闭页面` : '上传完成，正在检查并替换…';
          },
        });
        busy = false;
        await showList(`${station.name}已替换，立即生效。访客重新打开该站房即可看到；如不满意，可在“历史版本与撤下”里恢复。`);
      } catch (err) {
        busy = false;
        bar.hidden = true;
        back.disabled = false;
        confirm.disabled = false;
        confirm.textContent = '重试';
        status.textContent = `没有替换成功：${err.message}。线上仍是原来的模型。`;
      }
    });
  }

  view.addEventListener('change', (e) => {
    const file = e.target.closest('[data-file]')?.files?.[0];
    if (!file) return;
    const station = data.items.find((s) => s.assetCode === e.target.closest('[data-code]').dataset.code);
    e.target.value = '';
    const status = view.querySelector('.status');
    if (!/\.glb$/i.test(file.name)) { status.textContent = `“${file.name}”不是 .glb 文件。IFC、Revit、FBX 等请让设计院先导出为 .glb。`; return; }
    if (file.size > data.maxBytes) { status.textContent = `“${file.name}”有 ${mb(file.size)}，超过上限 ${mb(data.maxBytes)}，请让设计院压缩后重新导出。`; return; }
    showPreview(station, { file });
  });
  view.addEventListener('click', async (e) => {
    if (e.target.closest('[data-back]')) { showList(); return; }
    const station = data.items.find((s) => s.assetCode === e.target.closest('[data-code]')?.dataset.code);
    if (!station) return;
    if (e.target.closest('[data-look]')) { showPreview(station, { ref: station.modelRef }); return; }
    const restore = e.target.closest('[data-restore]');
    if (!restore) return;
    restore.disabled = true;
    try {
      await activateStationModel(station.assetCode, restore.dataset.restore || null);
      await showList(`${station.name}已${restore.dataset.restore ? '恢复到所选版本' : '撤下模型'}，立即生效。`);
    } catch (err) {
      restore.disabled = false;
      view.querySelector('.status').textContent = `操作失败：${err.message}。线上模型未改动。`;
    }
  });
  showList();
}
