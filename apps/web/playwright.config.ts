import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  workers: 1,
  retries: 0,
  reporter: 'list',
  // Baselines are Linux renders from CI, so other machines run the specs without comparing.
  ignoreSnapshots: !process.env.CI,
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}{ext}',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
      },
    },
  ],
  webServer: [
    {
      command: 'pnpm exec tsx e2e/start-server.ts',
      url: 'http://localhost:3101/socket.io/?EIO=4&transport=polling',
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        BOT_DELAY_MS: '50',
        ALLOWED_ORIGINS: 'http://localhost:4173',
      },
    },
    {
      command: 'pnpm exec vite --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        VITE_SERVER_URL: 'http://localhost:3101',
      },
    },
  ],
});
