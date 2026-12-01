// @ts-check
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  expect: { timeout: process.env.CI ? 30000 : 5000 },
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:8765',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      grepInvert: /@mobile-only/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'Mobile Chrome',
      grep: /@mobile/,
      use: { ...devices['Pixel 5'] },
    },
  ],
  webServer: {
    command: 'npm run build && npx --no-install vite preview --port 8765 --strictPort',
    url: 'http://localhost:8765',
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
});
