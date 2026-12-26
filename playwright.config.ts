import { defineConfig, devices } from '@playwright/test';

const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim();

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    // 界面默认跟随系统语言；固定 zh-CN 让中文链路可复现
    locale: 'zh-CN',
    trace: 'retain-on-failure',
    // CI 的容器通常以 root 运行，Chromium 需要显式关闭沙箱
    launchOptions: {
      ...(process.env.CI ? { args: ['--no-sandbox'] } : {}),
      ...(executablePath ? { executablePath } : {}),
    },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node tooling/serve.mjs apps/editor/dist 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
