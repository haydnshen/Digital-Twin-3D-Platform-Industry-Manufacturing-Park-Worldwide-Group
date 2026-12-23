// 层级目标：{ level:'site'|'workshop'|'line'|'device'|'building', workshop?, line?, device?, building? }
import { getDevice, getLine } from '../model/plant-model.mjs';

export function targetOfCode(site, code, buildings = []) {
  const raw = String(code || '').trim();
  if (!raw) return null;
  const key = raw.toUpperCase();
  if (key === site.code) return { level: 'site' };
  const d = getDevice(key);
  if (d?.site === site.code) return { level: 'device', workshop: d.workshop, line: d.line, device: d.code };
  const l = getLine(key);
  if (l?.site === site.code) return { level: 'line', workshop: l.workshop, line: l.code };
  if (site.workshops.some((w) => w.code === key)) return { level: 'workshop', workshop: key };
  const b = buildings.find((m) => m.code.toUpperCase() === key);
  return b ? { level: 'building', building: b.index } : null;
}

export function parentOf(t) {
  if (t.level === 'device') return { level: 'line', workshop: t.workshop, line: t.line };
  if (t.level === 'line') return { level: 'workshop', workshop: t.workshop };
  return { level: 'site' };
}

export const codeOf = (site, t) => t.device || t.line || t.workshop || site.code;

export function crumbsOf(site, t, buildings = []) {
  const trail = [{ label: '园区', target: { level: 'site' } }];
  if (t.level === 'building') trail.push({ label: buildingLabel(buildings[t.building]), target: t });
  if (t.workshop) {
    const w = site.workshops.find((x) => x.code === t.workshop);
    trail.push({ label: w.name, target: { level: 'workshop', workshop: w.code } });
    if (t.line) {
      const l = w.lines.find((x) => x.code === t.line);
      trail.push({ label: l.name, target: { level: 'line', workshop: w.code, line: l.code } });
      if (t.device) trail.push({ label: getDevice(t.device).name, target: t });
    }
  }
  return trail;
}

// 演示站名称脱敏：建筑轮廓来自公开地图，不显示其中的真实企业/楼宇名
export const buildingLabel = (m) => `单体 #${(m?.index ?? 0) + 1}`;
