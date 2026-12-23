// 专题图层定义：所有指标都由快照现算，不写死任何读数。
import { meterAt, siteMWAt } from '../model/plant-model.mjs';
import { num } from './format.js';

// 有独立三维模型的能源站房 (资产编码, 名称)。只有苏州园区有站房台账，其他园区不加载模型。
export const STATION_ASSETS = {
  'SITE-EAST-01': {
    ELECTRICAL: [['SUBSTATION-01', '总变电站']],
    THERMAL: [['HEAT-EX-01', '换热站']],
    ENERGY: [['CHILLER-01', '制冷机站'], ['AIR-STATION-01', '空压机站']],
  },
};

export const TOPIC_LAYER_DEFS = {
  ELECTRICAL: {
    title: '电力专题', color: 0x67e8f9, station: '总变电站', page: 'power',
    metrics: (s) => [['总负荷', `${num(s.power.mw, 1)} MW`], ['功率因数', num(s.power.pf, 3)], ['主变负载率', `${num(s.power.transformerLoad, 1)}%`], ['母线电压', `${num(s.power.voltageKV, 1)} kV`]],
    rows: (s) => s.power.transformers.map((t) => [t.name, `${num(t.mw, 1)} MW · 负载 ${num(t.load, 1)}% · 油温 ${num(t.oilTemp, 1)}°C`]),
    trend: ['总负荷', siteMWAt],
  },
  THERMAL: {
    title: '热网专题', color: 0xf59e0b, station: '换热站', page: 'heat',
    metrics: (s) => [['蒸汽流量', `${num(s.heat.steamTH, 1)} t/h`], ['供汽压力', `${num(s.heat.steamMPa, 2)} MPa`], ['供汽温度', `${num(s.heat.steamC)} °C`], ['热功率', `${num(s.heat.heatMW, 1)} MW`]],
    rows: (s) => s.heat.heatStations.map((h) => [h.name, `${num(h.steamTH, 1)} t/h · 供/回 ${num(h.supplyC, 1)}/${num(h.returnC, 1)}°C · 压差 ${num(h.dpMPa, 3)} MPa`]),
    trend: ['蒸汽流量', meterAt(3)],
  },
  ENERGY: {
    title: '供冷专题', color: 0x4ade80, station: '制冷机站', page: 'energy',
    metrics: (s) => [['供冷量', `${num(s.energy.coldMW, 1)} MW`], ['平均 COP', num(s.energy.chillers.reduce((n, c) => n + c.cop, 0) / s.energy.chillers.length, 2)], ['用水流量', `${num(s.energy.waterTH)} t/h`], ['碳排速率', `${num(s.energy.carbonTH, 1)} t/h`]],
    rows: (s) => s.energy.chillers.map((c) => [c.name, `${num(c.coldMW, 1)} MW · COP ${num(c.cop, 2)} · 供/回 ${num(c.supplyC, 1)}/${num(c.returnC, 1)}°C`]),
    trend: ['供冷量', meterAt(8)],
  },
};
