import { defineConfig } from '@playwright/test';

// 真机/接口冒烟测试配置。
// 默认只打后端接口（不自动起后端，避免依赖 Postgres/EMQX 已就绪）。
// 用法：
//   1) 后端已运行在 3000：            npm run test:smoke
//   2) 让 Playwright 自动拉起后端：    SMOKE_START_BACKEND=1 npm run test:smoke
//   3) 指向别的地址：                 SMOKE_BASE_URL=http://host:port npm run test:smoke
const baseURL = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:3000';
const startBackend = process.env.SMOKE_START_BACKEND === '1';

const config = {
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  report: [['list']],
  use: {
    baseURL,
    extraHTTPHeaders: { Accept: 'application/json' },
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'smoke' }],
};

if (startBackend) {
  config.webServer = {
    command: 'node ../backend/server.js',
    url: `${baseURL}/api/readiness`,
    reuseExistingServer: true,
    timeout: 120_000,
    cwd: new URL('.', import.meta.url).pathname,
  };
}

export default defineConfig(config);
