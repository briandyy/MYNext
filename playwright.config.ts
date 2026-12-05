import { defineConfig, devices } from '@playwright/test';

/**
 * Session A browser tests run against the production build (`vite preview`) in fixture mode.
 * Clock and timezone are fixed so screenshots are deterministic. Single worker: the dev machine is memory-constrained.
 */
const common = { timezoneId: 'Asia/Kuala_Lumpur', locale: 'en-US' };
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e.json' }]],
  // E2E_BASE_URL=https://… runs the same suite against a deployed build (no local server is started)
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: process.env.E2E_BASE_URL ? undefined : { command: 'npx vite preview --port 4173 --strictPort --host 127.0.0.1', url: 'http://127.0.0.1:4173', reuseExistingServer: true, timeout: 60_000 },
  projects: [
    { name: 'desktop-light', use: { ...devices['Desktop Chrome'], ...common, viewport: { width: 1366, height: 768 }, colorScheme: 'light' } },
    { name: 'desktop-dark', use: { ...devices['Desktop Chrome'], ...common, viewport: { width: 1366, height: 768 }, colorScheme: 'dark' } },
    { name: 'mobile-light', use: { ...devices['Pixel 7'], ...common, viewport: { width: 393, height: 870 }, colorScheme: 'light' } },
    { name: 'mobile-dark', use: { ...devices['Pixel 7'], ...common, viewport: { width: 393, height: 870 }, colorScheme: 'dark' } },
  ],
});
