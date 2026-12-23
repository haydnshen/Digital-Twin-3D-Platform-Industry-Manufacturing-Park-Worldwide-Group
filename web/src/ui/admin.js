// 管理员工具(仅 ADMIN / SUPER_ADMIN 登录后按需加载)：站房模型、台账导入、槽位审查、厂家接入、部署检查。
import {
  fetchAssets, fetchModelVersions, fetchReadiness, fetchSupplierPackages, saveAssetSlotBinding,
  saveSupplierPackage, updateSupplierPackageStatus,
} from '../data/data-client.js';
import { esc } from '../data/format.js';
import { openModal } from './modal.js';
import { UPLOAD_HTML, initUploadEntry } from './upload.js';
import { showToast } from './toast.js';

const empty = (text) => `<p class="note">${esc(text)}</p>`;

export function initAdmin({ section, site, hooks }) {
  const grid = section.querySelector('.tools-grid');
  grid.innerHTML = '<button type="button" class="lead" data-admin="models">站房模型（上传 / 替换）</button><button type="button" data-admin="upload">台账与底图</button><button type="button" data-admin="slots">槽位审查</button><button type="button" data-admin="supplier">厂家接入</button><button type="button" data-admin="ready">部署检查</button>';
  section.hidden = false;
  const actions = { models: openModels, upload: openUpload, slots: openSlots, supplier: openSupplier, ready: openReadiness };
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-admin]');
    if (b) actions[b.dataset.admin]();
  });

  async function openModels() {
    try {
      (await import('./station-models.js')).openStationModels({ site });
    } catch {
      showToast('页面加载失败，请检查网络后重试');
    }
  }

  function openUpload() {
    const modal = openModal({ title: '台账与底图', html: UPLOAD_HTML, wide: true });
    initUploadEntry(modal.body, {
      onAssetTree: hooks.applyAssetTree,
      onCadImage: hooks.applyCadImage,
    });
  }

  async function openSlots() {
    const modal = openModal({ title: '资产槽位审查', wide: true, html: '<p class="note" data-summary></p><div class="rows" data-list></div>' });
    const summary = modal.body.querySelector('[data-summary]');
    const list = modal.body.querySelector('[data-list]');
    async function load() {
      summary.textContent = '正在读取资产台账…';
      try {
        const slots = hooks.slots();
        const { items = [] } = await fetchAssets(3000);
        const rows = items.filter((a) => a.asset_code && a.asset_code !== 'UNASSIGNED').map((a) => ({ ...a, bound: slots.has(a.asset_code) }));
        const unbound = rows.filter((a) => !a.bound);
        summary.textContent = `资产 ${rows.length} 个 · 已绑定 ${rows.length - unbound.length} 个 · 未绑定 ${unbound.length} 个 · 当前槽位 ${slots.size} 个`;
        list.innerHTML = `<datalist id="slot-options">${[...slots.entries()].slice(0, 500).map(([code, name]) => `<option value="${esc(code)}">${esc(name)}</option>`).join('')}</datalist>`
          + [...unbound, ...rows.filter((a) => a.bound)].slice(0, 120).map((a) => (a.bound
            ? `<div class="row"><span>${esc(a.name || a.asset_code)}</span><b>${esc(a.asset_code)}</b><i class="ok">已绑定</i></div>`
            : `<div class="row"><span>${esc(a.name || a.asset_code)}</span><b>${esc(a.asset_code)}</b><input value="${esc(a.model_ref || a.asset_code)}" list="slot-options" aria-label="槽位引用" /><button type="button" data-preview>预览</button><button type="button" data-bind="${esc(a.asset_code)}">确认</button></div>`)).join('');
      } catch (err) {
        summary.textContent = `读取失败：${err.message}`;
        list.innerHTML = empty('后端资产接口不可用时无法审查槽位绑定。');
      }
    }
    list.addEventListener('click', async (e) => {
      const button = e.target.closest('button');
      if (!button) return;
      const slotRef = button.closest('.row').querySelector('input').value.trim();
      if (!slotRef) return;
      if (button.hasAttribute('data-preview')) {
        if (!hooks.slots().has(slotRef)) { summary.textContent = `未找到槽位：${slotRef}`; return; }
        modal.close();
        hooks.focus(slotRef);
        return;
      }
      button.textContent = '保存中';
      try {
        await saveAssetSlotBinding(button.dataset.bind, slotRef);
        await load();
      } catch (err) {
        button.textContent = '失败';
        summary.textContent = `保存失败：${err.message}`;
      }
    });
    load();
  }

  function openSupplier() {
    const modal = openModal({
      title: '厂家系统与模型接入',
      wide: true,
      html: `<p class="note">上传二次开发上位机、信号表或模型包，审核通过后进入槽位绑定与旧系统迭代。</p>
        <form>
          <label class="field">厂家名称<input name="vendorName" placeholder="例如：自控供应商 / BIM 供应商" required /></label>
          <label class="field">系统类型<input name="systemType" placeholder="SCADA / EMS / BIM / PLC Gateway" required /></label>
          <label class="field">接口或模型引用<input name="reference" placeholder="API 地址、模型包编号、文件路径或版本号" required /></label>
          <label class="field">接入范围<input name="scope" placeholder="基地 / 站房 / 产线 / 设备资产编码" /></label>
          <button class="primary-btn" type="submit">提交审核</button>
        </form>
        <div class="status" aria-live="polite">等待填写接入信息。</div>
        <div class="rows" data-list></div>`,
    });
    const status = modal.body.querySelector('.status');
    const list = modal.body.querySelector('[data-list]');
    async function load() {
      list.innerHTML = empty('正在读取厂家接入包…');
      try {
        const [{ items = [] }, versions] = await Promise.all([fetchSupplierPackages(), fetchModelVersions()]);
        list.innerHTML = items.slice(0, 12).map((p) => {
          const own = (versions.items || []).filter((v) => v.supplier_package_id === p.id);
          const state = p.status || 'PENDING_REVIEW';
          const closed = state === 'APPROVED' || state === 'REJECTED' ? 'disabled' : '';
          const version = own[0] ? `模型版本 ${own.length} · ${own[0].file_available ? '文件就绪' : '文件待部署'} · ${own[0].model_ref}` : p.reference;
          return `<div class="row"><span>${esc(p.vendor_name)}<small>${esc(p.system_type)} · ${esc(p.scope || p.site_code || '--')} · ${esc(version)}</small></span><b>${esc(state)}</b>
            <button type="button" data-id="${esc(p.id)}" data-to="APPROVED" ${closed}>通过</button><button type="button" data-id="${esc(p.id)}" data-to="REJECTED" ${closed}>驳回</button><button type="button" data-id="${esc(p.id)}" data-to="ITERATING_LEGACY">迭代</button></div>`;
        }).join('') || empty('暂无厂家接入包。');
      } catch (err) {
        list.innerHTML = empty(`读取失败：${err.message}`);
      }
    }
    modal.body.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.target));
      try {
        const result = await saveSupplierPackage({ ...payload, siteCode: site.code });
        status.textContent = `已提交审核：${result.package?.status || 'PENDING_REVIEW'} / ${result.package?.id || ''}`;
        await load();
      } catch (err) {
        status.textContent = `提交失败：${err.message}`;
      }
    });
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-to]');
      if (!b) return;
      b.textContent = '处理中';
      try {
        await updateSupplierPackageStatus(b.dataset.id, b.dataset.to);
        await load();
      } catch (err) {
        b.textContent = '失败';
        status.textContent = `审核失败：${err.message}`;
      }
    });
    load();
  }

  async function openReadiness() {
    const modal = openModal({ title: '部署就绪检查', wide: true, html: empty('正在检查部署状态…') });
    try {
      const data = await fetchReadiness();
      const c = data.checks || {};
      const rows = [
        ['数据库连接', c.database], ['基地台账', c.sites > 0, `${c.sites || 0} 个`], ['资产台账', c.assets > 0, `${c.assets || 0} 个`],
        ['专题绑定', c.topicBindings > 0, `${c.topicBindings || 0} 条`], ['24h遥测', c.telemetry24h > 0, `${c.telemetry24h || 0} 条`],
        ['模型版本', c.modelVersions > 0, `${c.modelVersions || 0} 个`], ['前端构建', c.frontendDist],
        ['JWT密钥', c.jwtSecretConfigured, c.jwtSecretConfigured ? '已配置' : '使用开发默认值'], ['NODE_ENV', c.productionNodeEnv, c.nodeEnv || 'development'],
        ['公开演示GET', !c.publicDemoGets, c.publicDemoGets ? 'demo open' : 'closed'], ['大文件上传', c.streamingUpload, c.streamingUpload ? 'streaming' : 'buffered MVP'],
      ];
      modal.body.innerHTML = `<p class="note">${data.ready ? '已具备演示部署条件' : '部署条件未完整'} · ${esc(data.mode)}</p><div class="rows">${rows.map(([name, ok, note]) => `<div class="row"><span>${name}</span><b>${esc(note || '')}</b><i class="${ok ? 'ok' : 'bad'}">${ok ? 'OK' : 'TODO'}</i></div>`).join('')}</div>${empty((data.next || []).join(' / '))}`;
    } catch (err) {
      modal.body.innerHTML = empty(`检查失败：${err.message}`);
    }
  }
}
