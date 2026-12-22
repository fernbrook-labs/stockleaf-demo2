import { defineConfig, devices } from '@playwright/test';

// サーバーはテストごとに起動する。時刻とDBを、テストごとに変えるため
export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: 'list',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
