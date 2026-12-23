// 与目录页(book)的 iframe 通信契约：{ type:'twin3d', phase, ... }，仅限同源。
export function postTwin(phase, extra = {}) {
  try {
    window.parent.postMessage({ type: 'twin3d', phase, ...extra }, location.origin);
  } catch {
    /* 父页面不可达时忽略 */
  }
}
