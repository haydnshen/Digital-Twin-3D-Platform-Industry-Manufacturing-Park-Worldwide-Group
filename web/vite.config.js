import { defineConfig } from 'vite';

// 路线A 前端工程配置。
// - base 设为相对路径，便于将来由后端静态托管 dist/（缝合步骤）。
// - three 的 webgpu/tsl 子路径走 ESM，无需特殊别名。
export default defineConfig({
  base: './',
  server: { host: true, port: 5174 },
  build: { target: 'esnext', outDir: 'dist' },
});
