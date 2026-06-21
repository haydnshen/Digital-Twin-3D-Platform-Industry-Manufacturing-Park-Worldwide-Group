// 驱动 Schema (SPEC B6 白盒化)。instanceMap / assetSlots 运行时由各 Level 填充。
export const FactoryCoreSchema = {
  projectName: '通用数字孪生基地',
  renderer: { type: 'WebGPU', fallback: 'WebGL2', shaderLang: 'TSL' },
  levels: {
    level1_Env: { name: '园区宏观', type: 'WhiteModel_Extrude', src: 'sample-buildings.geojson', style: 'clay', draco: true, lod: true },
    level2_Build: { name: '厂房单体', type: 'XRay_NodeMaterial', highlightColor: 0x63e3eb, lazyFetch: true, draco: true, lod: true },
    level3_Floor: { name: '楼层剖切', type: 'ClippingBox', transition: 'exploded', draco: true, lod: true },
    level4_Asset: { name: '海量设备', type: 'BatchedMesh', lod: ['high', 'shell', 'block12'] },
  },
  // 实例 ↔ 设备映射 (拾取必需)：instanceId -> { deviceId, type, ... }
  instanceMap: new Map(),
  // 资产槽位 (模型替换必需)：assetCode -> { anchor, replacedGlb }
  assetSlots: new Map(),
};

// 设备类型 → 颜色 (逐实例着色用)
export const TYPE_COLOR = {
  FORMATION_CABINET: 0x9be7ff,
  ASSEMBLY_CELL: 0x7bdcff,
  TEST_STATION: 0xf2d27d,
  CHILLER: 0x83e3ff,
  AIR_COMPRESSOR: 0x88b7ff,
  GENERIC_DEVICE: 0xc7d6d8,
};

export const TYPE_LIST = Object.keys(TYPE_COLOR).filter((t) => t !== 'GENERIC_DEVICE');
