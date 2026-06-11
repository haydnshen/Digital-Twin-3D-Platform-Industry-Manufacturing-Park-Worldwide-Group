import { MeshStandardNodeMaterial } from 'three/webgpu';

// Clay 风格 = 平面无贴图材质 (SPEC B1 Level1)：浅灰、弱粗糙、无剥色逻辑。
// 用 NodeMaterial 家族 (MeshStandardNodeMaterial)，满足 B0「TSL/NodeMaterial」要求，
// 且在 WebGL2 回退下同样有效。
export function createClayMaterial(color = 0x9fb0bb) {
  const mat = new MeshStandardNodeMaterial();
  mat.color.setHex(color);          // 冷调灰蓝，去除"泡沫白"廉价感
  mat.roughness = 0.82;
  mat.metalness = 0.06;
  mat.emissive.setHex(0x0a1a20);    // 极弱自发光，暗部不死黑
  mat.emissiveIntensity = 1.0;
  mat.flatShading = false;
  return mat;
}
