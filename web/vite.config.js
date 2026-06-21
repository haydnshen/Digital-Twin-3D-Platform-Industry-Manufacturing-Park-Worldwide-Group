import { defineConfig } from 'vite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 路线A 前端工程配置。
// - base 设为相对路径，便于将来由后端静态托管 dist/（缝合步骤）。
// - three 的 webgpu/tsl 子路径走 ESM，无需特殊别名。
//
// Windows EPERM 防御：
//   Vite 预构建依赖时会在 cacheDir 下创建 deps_temp_<rand> 再 rename 成 deps。
//   若 cacheDir 落在项目内（旧值 '.vite-cache'），易被杀软扫描 / 文件锁 /
//   上一次崩溃残留占用，触发 `EPERM: operation not permitted, mkdir ... deps_temp_*`。
//   现把 cacheDir 显式指向系统临时目录下一个固定可写子目录，避开项目内锁定；
//   仍可用 VITE_CACHE_DIR 环境变量覆盖。残留卡死时跑 `npm run clean` 再重启。
const cacheDir = process.env.VITE_CACHE_DIR || join(tmpdir(), 'vite-digital-twin');

export default defineConfig({
  base: './',
  cacheDir,
  plugins: [
    {
      // 防 ECONNRESET：吞掉客户端(Cloudflare 隧道/浏览器)断连引发的 socket error，
      // 避免 Vite 进程被 Unhandled 'error' event 整个带崩(隧道长连接掉线时高发)
      name: 'suppress-conn-reset',
      configureServer(server) {
        server.httpServer.on('connection', (socket) => socket.on('error', () => {}));
        process.on('uncaughtException', (err) => {
          if (err && (err.code === 'ECONNRESET' || err.code === 'EPIPE' || err.code === 'ECANCELED')) return;
          console.error('[uncaughtException]', err);
        });
      },
    },
  ],
  server: { 
    host: true, 
    port: 5175,          // 🔥 锁死到 5175 端口，防止 Vite 再次飘到其他端口导致隧道对不上
    allowedHosts: true  // 🔥 核心：解除 Vite 6 域名检查，彻底干掉 403 Forbidden 报错！
  },
  optimizeDeps: {
    // 留默认发现，避免误伤 three 的 webgpu/tsl 子路径导入；
    // 只把已知重依赖固定进预构建，减少首次扫描生成 deps_temp 的次数。
    include: ['three', 'leaflet', 'stats-gl', 'lil-gui'],
  },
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