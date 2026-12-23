import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { uniform, float, dot, clamp, oneMinus, normalView, positionViewDirection } from 'three/tsl';

// X-Ray 节点材质 (SPEC B1 Level2)：外壳半透明玻璃 + fresnel 边缘高亮。
// 用 TSL (NodeMaterial)，禁止 ShaderMaterial / 裸 GLSL；WebGL2 回退下同样有效。
export function createXrayMaterial(colorHex = 0x63e3eb, baseAlpha = 0.26) {
  const mat = new MeshBasicNodeMaterial();
  mat.transparent = true;
  mat.depthWrite = false;
  mat.side = THREE.DoubleSide;

  const baseColor = uniform(new THREE.Color(colorHex));
  const alpha = uniform(baseAlpha);

  // fresnel：1 - (N·V)，边缘趋近 1
  const fres = oneMinus(clamp(dot(normalView, positionViewDirection), float(0), float(1)));

  mat.colorNode = baseColor.mul(float(0.55).add(fres.mul(1.25)));
  mat.opacityNode = alpha.add(fres.mul(0.34));
  mat.userData.isXray = true;
  return mat;
}
