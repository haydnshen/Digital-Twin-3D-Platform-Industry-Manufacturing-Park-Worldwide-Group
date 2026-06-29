// ==========================================================================
// host-bridge.js —— 自托管 three-editor ↔ 平台 postMessage 桥（同源）
// --------------------------------------------------------------------------
// 用途：把开源 three-editor 嵌入平台 iframe 后，承担原山海鲸运行端的内外通信。
// 协议与平台侧 web/src/platform/vendor-bridge.js 完全对齐：
//   · 入站(父→编辑器) action 白名单:
//       locateAsset / openStation / switchSite / loadScene / loadModel / setOption / requestDataRefresh
//   · 出站(编辑器→父) action:
//       sceneReady / assetSelected / runtimeError
//   · 信封: { source:'three-editor', action, requestId:'', payload }
//
// 同源假设：编辑器由平台在 /editor/ 前缀下托管，与平台同 origin；
// 故 targetOrigin / origin 校验均用 window.location.origin，安全且简单。
//
// 资产身份约定：场景对象以 name 或 userData.assetCode 携带平台资产编码；
// 选中/定位均据此双向映射，替代山海鲸的 vendorElementId。
// ==========================================================================
import { createGsapAnimation, getObjectViews } from 'three-editor-cores';

const PLATFORM_ORIGIN = window.location.origin; // 同源

// 入站 action 白名单（与平台出站白名单一致 + 本端扩展的 loadScene/loadModel）
const ALLOWED_INBOUND = new Set([
  'locateAsset',
  'openStation',
  'switchSite',
  'loadScene',
  'loadModel',
  'setOption',
  'requestDataRefresh',
]);

let editorRef = null; // 当前 ThreeEditor 实例
let createSceneRef = null; // 重新装载场景的回调(scene.vue 暴露)

// --- 出站：编辑器 → 父 ---------------------------------------------------
function sendToParent(action, payload = {}) {
  try {
    window.parent.postMessage(
      { source: 'three-editor', action, requestId: '', payload },
      PLATFORM_ORIGIN,
    );
  } catch (_) {
    /* 同源 postMessage 失败可忽略 */
  }
}

function getEditor() {
  return editorRef && editorRef.threeEditor ? editorRef.threeEditor : null;
}

// 从选中 info 提取资产身份(优先 userData.assetCode，回退对象 name)
function extractIdentity(info) {
  const m = (info && (info.currentRootModel || info.currentModel)) || null;
  if (!m) return null;
  const ud = m.userData || {};
  return {
    assetCode: ud.assetCode || m.name || '',
    name: ud.name || m.name || '',
    type: ud.type || '',
    floor: ud.floor || '',
  };
}

// 供 scene.vue 的 getSceneEvent 回调调用：选中 → 上报父级
export function notifySelection(info) {
  const id = extractIdentity(info);
  if (id && id.assetCode) sendToParent('assetSelected', id);
}

// --- 场景对象查找 / 聚焦 -------------------------------------------------
function findObjectByAssetCode(ed, code) {
  if (!code) return null;
  let hit = null;
  try {
    ed.viewer.scene.traverse((o) => {
      if (hit) return;
      const ud = o.userData || {};
      if (ud.assetCode === code || o.name === code) hit = o;
    });
  } catch (_) {}
  return hit;
}

function focusObject(ed, obj) {
  try {
    ed.setOutlinePass?.([obj]);
    const { camera, controls } = ed.viewer;
    const view = getObjectViews(obj) || {};
    if (view.maxView) createGsapAnimation(camera.position, view.maxView);
    if (view.target) createGsapAnimation(controls.target, view.target);
  } catch (_) {
    /* 聚焦失败不影响主流程 */
  }
}

// --- 模型 / 场景装载 -----------------------------------------------------
function loadModel(ed, { url, type = 'GLTF', assetCode = '' } = {}) {
  if (!url || typeof ed.setModelFromInfo !== 'function') return;
  const res = ed.setModelFromInfo({ type, url }) || {};
  const loaderService = res.loaderService;
  if (!loaderService) return;
  loaderService.complete = (m) => {
    if (m && assetCode) {
      m.userData = { ...(m.userData || {}), assetCode };
      if (!m.name) m.name = assetCode;
    }
    if (m) focusObject(ed, m);
  };
}

async function loadScene(url) {
  if (!url || typeof createSceneRef !== 'function') return;
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) return;
    const sceneParams = await r.json();
    createSceneRef(sceneParams);
  } catch (_) {
    /* 场景装载失败静默 */
  }
}

// --- 入站：父 → 编辑器 ---------------------------------------------------
async function handleInbound(action, payload = {}) {
  const ed = getEditor();
  if (!ed) return;
  try {
    if (action === 'locateAsset' || action === 'openStation') {
      const code = String(payload.assetCode || payload.stationCode || '');
      const obj = findObjectByAssetCode(ed, code);
      if (obj) focusObject(ed, obj);
    } else if (action === 'switchSite') {
      // 站点切换：v1 仅回报就绪(携带 siteCode)；按站点加载场景留待场景映射完善后
      sendToParent('sceneReady', { siteCode: String(payload.siteCode || '') });
    } else if (action === 'loadModel') {
      loadModel(ed, payload);
    } else if (action === 'loadScene') {
      await loadScene(payload.url);
    } else if (action === 'requestDataRefresh') {
      sendToParent('sceneReady', {});
    }
    // setOption：预留，v1 不处理
  } catch (e) {
    sendToParent('runtimeError', { message: String((e && e.message) || e) });
  }
}

// --- boot: ?model= / ?scene= / ?assetCode= 自动加载 ----------------------
function autoboot() {
  const ed = getEditor();
  if (!ed) return;
  const params = new URLSearchParams(window.location.search);
  const scene = params.get('scene');
  const model = params.get('model');
  if (scene) loadScene(scene);
  else if (model) loadModel(ed, { url: model, type: 'GLTF', assetCode: params.get('assetCode') || '' });
}

// --- 安装 ----------------------------------------------------------------
// emitEditor: scene.vue 的 props.emitEditor(其 .threeEditor 为编辑器实例)
// createScene: 重新装载场景的回调
export function installHostBridge(emitEditor, createScene) {
  editorRef = emitEditor;
  if (typeof createScene === 'function') createSceneRef = createScene;

  window.addEventListener('message', (event) => {
    if (event.origin !== PLATFORM_ORIGIN) return; // 同源校验
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (!ALLOWED_INBOUND.has(data.action)) return;
    handleInbound(data.action, data.payload || {});
  });

  // 就绪上报
  sendToParent('sceneReady', {});
  // 自动加载(URL 参数)
  setTimeout(autoboot, 300);
}
