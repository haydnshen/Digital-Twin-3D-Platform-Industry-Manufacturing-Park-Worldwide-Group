// 数值展示口径：功率 MW(园区/车间/产线)、kW(设备)；电量 MWh / 万kWh；蒸汽 t/h。
import { STATUS } from '../model/plant-model.mjs';

export const num = (v, digits = 0) => Number(v).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const mw = (kw, digits = 1) => num(kw / 1000, digits);
// 不足 1 万 MWh 用 MWh，否则用 万kWh (1 MWh = 0.1 万kWh)
export const energy = (mwh) => (mwh < 10_000 ? { value: num(mwh, mwh < 100 ? 1 : 0), unit: 'MWh' } : { value: num(mwh / 10, 0), unit: '万kWh' });
export const wan = (v, digits = 1) => num(v / 10_000, digits);
export const statusText = (key) => STATUS[key]?.text || key;
export const STATUS_COLOR = Object.freeze({ RUN: 0x34d399, IDLE: 0x7b8a9e, WARN: 0xfbbf24, ALARM: 0xf8515d });
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
