import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const requireFromWeb = createRequire(path.resolve('web/package.json'));
const threePath = requireFromWeb.resolve('three');
const exporterPath = requireFromWeb.resolve('three/examples/jsm/exporters/GLTFExporter.js');
const THREE = await import(pathToFileURL(threePath));
const { GLTFExporter } = await import(pathToFileURL(exporterPath));

const outDir = path.resolve('backend/public/models/stations');
fs.mkdirSync(outDir, { recursive: true });

const specs = [
  ['substation-demo.glb', 0x67e8f9, [[0, 0.45, 0, 4.8, 0.9, 3.2], [-1.4, 1.25, -0.8, 0.7, 1.6, 0.8], [0, 1.05, 0.8, 1.2, 1.2, 0.5], [1.4, 1.15, -0.5, 0.8, 1.4, 0.8]]],
  ['thermal-demo.glb', 0xf59e0b, [[0, 0.4, 0, 4.6, 0.8, 2.8], [-1.2, 1.0, 0, 0.9, 1.2, 0.9], [0.4, 0.9, 0, 1.6, 0.8, 0.8], [1.6, 0.9, 0, 0.8, 0.9, 0.8]]],
  ['air-compressor-demo.glb', 0x4ade80, [[0, 0.35, 0, 4.8, 0.7, 2.6], [-1.5, 0.95, 0, 1.4, 0.9, 0.9], [0.1, 0.95, 0, 1.4, 0.9, 0.9], [1.5, 0.95, 0, 1.0, 0.9, 0.9]]],
  ['chiller-demo.glb', 0x60a5fa, [[0, 0.35, 0, 4.8, 0.7, 2.8], [-1.4, 0.9, 0, 1.2, 0.9, 1.2], [0.2, 0.9, 0, 1.2, 0.9, 1.2], [1.6, 1.3, 0, 0.8, 1.7, 0.8]]],
];

for (const [name, color, boxes] of specs) {
  const scene = new THREE.Scene();
  scene.name = name.replace(/\.glb$/, '');
  const baseMat = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.18 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.75, metalness: 0.05 });
  boxes.forEach(([x, y, z, sx, sy, sz], index) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), index === 0 ? darkMat : baseMat);
    mesh.position.set(x, y, z);
    mesh.name = `${scene.name}_part_${index}`;
    scene.add(mesh);
  });
  const exporter = new GLTFExporter();
  const arrayBuffer = await exporter.parseAsync(scene, { binary: true });
  fs.writeFileSync(path.join(outDir, name), Buffer.from(arrayBuffer));
}

console.log(`Generated ${specs.length} station GLB files in ${outDir}`);
