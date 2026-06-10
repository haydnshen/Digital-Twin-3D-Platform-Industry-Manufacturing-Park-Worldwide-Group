import { MeshStandardNodeMaterial } from 'three/webgpu';

// Clay 风格 = 平面无贴图材质 (SPEC B1 Level1)：浅灰、弱粗糙、无剥色逻辑。
// 用 NodeMaterial 家族 (MeshStandardNodeMaterial)，满足 B0「TSL/NodeMaterial」要求，
// 且在 WebGL2 回退下同样有效。
export function createClayMaterial(color = 0xd2d8da) {
  const mat = new MeshStandardNodeMaterial();
  mat.color.setHex(color);
  mat.roughness = 0.9;
  mat.metalness = 0.0;
  mat.flatShading = false;
  return mat;
}
