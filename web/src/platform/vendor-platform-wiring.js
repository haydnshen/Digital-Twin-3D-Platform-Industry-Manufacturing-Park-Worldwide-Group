// ==========================================================================
// 供应商运行端 ↔ 平台 双向联动 接线 (Phase B/D)
// --------------------------------------------------------------------------
// 由 main.js 在创建 platformShell / objectStatusPanel / alarmPanel 之后调用：
//   wireVendorPlatform({ platformShell, objectStatusPanel, alarmPanel, showToast });
//
// 职责 (只做"事件订阅 + 出站桥暴露"，不持有业务状态)：
//   出站: window.__vendor  ← platformShell.vendorBridge (locateAsset/openStation/switchSite)
//   入站: vendor:asset-selected    → objectStatusPanel.setSelection(...)
//         vendor:alarm-selected    → alarmPanel.refresh()
//         vendor:station-selected  → 站房弹窗入口 (预留)
//         vendor:runtime-error     → toast 告警
//
// 供应商侧事件由 vendor-iframe.js 的 buildHandlers 派发；本模块只负责把它们接回平台面板。
// 所有依赖通过参数注入，避免与 main.js 的其它逻辑耦合，也便于单测/隔离提交。
// ==========================================================================
export function wireVendorPlatform({ platformShell, objectStatusPanel, alarmPanel, showToast } = {}) {
  // 出站：暴露给业务侧 (告警/资产/站房点击) 调用，向活动供应商 iframe 发定位/打开/切换。
  try { window.__vendor = platformShell?.vendorBridge; } catch { /* ignore */ }

  // 站房弹窗入口 (预留)：供应商侧 stationSelected 时触发；现场接入站房模块时替换为真实弹窗。
  window.__openVendorStation = (payload = {}) => {
    const code = payload?.stationCode || payload?.assetCode || '';
    if (typeof showToast === 'function') showToast(`供应商站房入口 (预留)：${code || '未知站房'}`);
  };

  // 入站：把供应商侧选中事件转回平台右侧面板 (复用现有 objectStatusPanel / alarmPanel)。
  const onAssetSelected = (e) => {
    const payload = e?.detail?.payload || {};
    const assetCode = payload.assetCode;
    if (assetCode && objectStatusPanel) {
      objectStatusPanel.setSelection({ kind: 'device', name: payload.name || assetCode, deviceId: assetCode, assetCode });
    }
  };
  const onAlarmSelected = () => { alarmPanel?.refresh(); };
  const onStationSelected = (e) => { window.__openVendorStation?.(e?.detail?.payload || {}); };
  const onRuntimeError = (e) => {
    const payload = e?.detail?.payload || {};
    if (typeof showToast === 'function') {
      showToast(`供应商运行端异常：${payload.message || payload.error || '未知错误'}`, 'danger');
    }
  };

  window.addEventListener('vendor:asset-selected', onAssetSelected);
  window.addEventListener('vendor:alarm-selected', onAlarmSelected);
  window.addEventListener('vendor:station-selected', onStationSelected);
  window.addEventListener('vendor:runtime-error', onRuntimeError);

  return {
    teardown() {
      window.removeEventListener('vendor:asset-selected', onAssetSelected);
      window.removeEventListener('vendor:alarm-selected', onAlarmSelected);
      window.removeEventListener('vendor:station-selected', onStationSelected);
      window.removeEventListener('vendor:runtime-error', onRuntimeError);
    },
  };
}
