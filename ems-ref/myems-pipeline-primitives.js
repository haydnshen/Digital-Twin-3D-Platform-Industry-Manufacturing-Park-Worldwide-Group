export function validateModbusAddress(address = {}) {
  const errors = [];
  if (!Number.isInteger(address.slaveId) || address.slaveId < 1) errors.push('slaveId must be >= 1');
  if (![1, 2, 3, 4].includes(address.functionCode)) errors.push('functionCode must be one of 1,2,3,4');
  if (!Number.isInteger(address.offset) || address.offset < 0) errors.push('offset must be >= 0');
  if (!Number.isInteger(address.registers) || address.registers < 1) errors.push('registers must be >= 1');
  if (!address.format) errors.push('format is required');
  if (typeof address.byteSwap !== 'boolean') errors.push('byteSwap must be boolean');
  return { ok: errors.length === 0, errors };
}

export function calibratePointValue(rawValue, { ratio = 1, offset = 0 } = {}) {
  const value = Number(rawValue);
  if (!Number.isFinite(value)) return { ok: false, value: null, quality: 'BAD' };
  return { ok: true, value: value * Number(ratio) + Number(offset), quality: 'GOOD' };
}

export function classifyPointStorage(point = {}) {
  if (point.objectType === 'ENERGY_VALUE') return { trendTable: 'energy', latestTable: 'energy_latest' };
  if (point.objectType === 'DIGITAL_VALUE') return { trendTable: 'digital', latestTable: 'digital_latest' };
  return { trendTable: 'analog', latestTable: 'analog_latest' };
}

export function normalizeMeterWindow(readings = [], { lowLimit = 0, highLimit = Infinity } = {}) {
  if (readings.length < 2) return { value: 0, quality: 'NO_DATA' };
  let max = Number(readings[0].value);
  let increment = 0;
  for (const row of readings.slice(1)) {
    const value = Number(row.value);
    if (!Number.isFinite(value)) continue;
    if (value > max) increment += value - max;
    max = value;
  }
  if (increment < lowLimit || increment > highLimit) return { value: 0, quality: 'OUT_OF_RANGE' };
  return { value: increment, quality: 'GOOD' };
}

export function buildTopicLayerSummary(systemCode, assets = []) {
  const matched = assets.filter((asset) => asset.systemCodes?.includes(systemCode));
  const alarmCount = matched.reduce((sum, asset) => sum + Number(asset.openAlarms || 0), 0);
  return { systemCode, assetCount: matched.length, alarmCount };
}
