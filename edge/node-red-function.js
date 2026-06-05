// ==========================================================================
// Node-RED Function 节点 · Modbus 原始值 -> 统一 MQTT 遥测报文
// --------------------------------------------------------------------------
// 适用：2号空压机 (air_compressor_02) 排气压力采集
//   Modbus: Slave 1, FC03 Holding Register, Addr 0x0010, uint16, scale 0.01
//   原始值 1000 -> pressure = 10.00 bar；预警阈值 > 8.5 bar
//
// 将本文件内容粘贴到 Node-RED 的 function 节点，上游接 modbus-read /
// modbus-flex-getter，下游接 mqtt out (topic 由本节点设置)。
// ==========================================================================

// 1) 兼容多种常见 Modbus 节点输出，提取原始寄存器值 rawPressure
let rawPressure;
const p = msg.payload;

if (Array.isArray(p)) {
    rawPressure = p[0];                         // 例: [1000]
} else if (p && Array.isArray(p.data)) {
    rawPressure = p.data[0];                    // 例: { data: [1000] }
} else if (p && Buffer.isBuffer(p.buffer)) {
    rawPressure = p.buffer.readUInt16BE(0);     // 例: { buffer: <Buffer ..> }
} else if (typeof p === 'number') {
    rawPressure = p;                            // 例: 1000
} else if (p && typeof p.value === 'number') {
    rawPressure = p.value;                      // 例: { value: 1000 }
}

// 2) 校验：非数字则告警并丢弃，避免向下游推送脏数据
if (typeof rawPressure !== 'number' || !isFinite(rawPressure)) {
    node.warn('[edge] invalid Modbus rawPressure: ' + JSON.stringify(p));
    return null;
}

// 3) 工程换算 + 保留两位小数
const SCALE = 0.01;
const pressure = Math.round(rawPressure * SCALE * 100) / 100;

// 4) 组装与后端/前端对齐的统一报文格式
const payload = {
    deviceId: 'air_compressor_02',
    timestamp: new Date().toISOString(),
    metrics: { pressure },
    raw: { pressure: rawPressure },
    status: { alarm: pressure > 8.5 },
};

msg.topic = 'factory/zoneB/compressor2/telemetry';
msg.payload = payload;
return msg;
