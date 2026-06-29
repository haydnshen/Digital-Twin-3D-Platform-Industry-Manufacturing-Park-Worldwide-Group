import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 自托管 three-editor 构建配置（替换商业山海鲸运行端/编辑端）。
// --------------------------------------------------------------------------
// - base '/editor/'：由平台 nginx(生产) 或 web/ vite proxy(开发) 统一在此前缀下托管。
//   编辑器内部用 import.meta.env.BASE_URL 解析 draco/字体等静态资源，确保 dev/prod 一致。
// - 已移除上游 transformIndexHtml 注入的广告/统计脚本（AdSense / Google Analytics / 百度统计）。
// - __SITE_URLS__ 原 github.io 外链置空，避免编辑器 UI 外发请求。
// - 删除 vitepress/docs（本工程不做文档站点），加速 npm install。
export default defineConfig({

  plugins: [vue()],

  define: {
    __SITE_URLS__: {
      doc: '',
      example: '',
      community: '',
      editor: '',
      github: '',
      blog: '',
      home: '',
      author: '',
      wxPay: '',
    },
  },

  build: {
    target: 'es2015',
    chunkSizeWarningLimit: 999999, // 最大打包体积
    cssCodeSplit: false, // css代码分割
  },

  base: '/editor/',

  server: {
    port: 7070,
    open: false,
    host: '0.0.0.0',
  },
})
