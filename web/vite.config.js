import { defineConfig } from 'vite';

// 路线A 前端工程配置。
// - base 设为相对路径，便于将来由后端静态托管 dist/（缝合步骤）。
// - three 的 webgpu/tsl 子路径走 ESM，无需特殊别名。
export default defineConfig({
  base: './',
  cacheDir: '.vite-cache',
  server: { host: true, port: 5174 },
  build: {
    target: 'esnext',
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/three/')) return 'three';
          if (id.includes('/leaflet/')) return 'leaflet';
          if (id.includes('/stats-gl/')) return 'stats';
          return 'vendor';
        },
      },
    },
  },
});
