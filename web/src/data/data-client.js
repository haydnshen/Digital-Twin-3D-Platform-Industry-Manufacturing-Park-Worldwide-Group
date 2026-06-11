// 实时数据客户端：连接「后端」WebSocket 获取遥测广播。
// 不直连 EMQX，避免在前端暴露 MQTT 凭证 (SPEC B0 / 架构基线)。
// 仅把数据交给上层，由上层决定只刷新当前选中/可见对象。
export function createDataClient({ onTelemetry, onStatus } = {}) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const host = location.hostname || 'localhost';
  // 与后端 API 同源；vite dev(5174) 下回退到后端 3000
  const port = location.port === '5174' ? '3000' : (location.port || '3000');
  const url = `${proto}://${host}:${port}/ws/telemetry`;
  let ws;
  let timer;

  function connect() {
    try {
      ws = new WebSocket(url);
    } catch {
      reconnect();
      return;
    }
    ws.onopen = () => onStatus && onStatus('online');
    ws.onclose = () => { onStatus && onStatus('offline'); reconnect(); };
    ws.onerror = () => onStatus && onStatus('error');
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        const data = msg.data || msg;
        const deviceId = data.deviceId || data.assetCode;
        if (deviceId) onTelemetry && onTelemetry(deviceId, data);
      } catch { /* 忽略非 JSON */ }
    };
  }
  function reconnect() {
    clearTimeout(timer);
    timer = setTimeout(connect, 4000);
  }

  connect();
  return { close: () => { clearTimeout(timer); ws && ws.close(); } };
}
