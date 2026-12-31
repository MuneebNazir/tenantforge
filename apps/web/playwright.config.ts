import { defineConfig, devices } from '@playwright/test';
import { API_DIR, API_ENV, API_PORT, WEB_ENV, WEB_URL } from './e2e/support/env';

/**
 * Browser tests against the built API and the built web app, on their usual ports. `pnpm test:e2e`
 * at the root builds both. Needs the compose services; `pnpm dev` must not be running.
 */
export default defineConfig({
  testDir: 'e2e',
  projects: [
    { name: 'tests' },
    // Not part of the tests, because it changes files that are committed.
    { name: 'screenshots', testMatch: 'screenshots/*.ts' },
  ],
  globalSetup: './e2e/support/global-setup.ts',
  // The tests share one API, one database and the rate limits.
  workers: 1,
  forbidOnly: true,
  timeout: 30_000,
  // On GitHub, failures also show up as annotations on the run.
  reporter: process.env.GITHUB_ACTIONS ? [['list'], ['github']] : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: WEB_URL,
    locale: 'en-GB',
    timezoneId: 'Europe/London',
    // Traces and videos would hold session cookies and API keys.
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  webServer: [
    {
      name: 'api',
      command: 'node dist/main.js',
      cwd: API_DIR,
      env: API_ENV,
      url: `http://127.0.0.1:${API_PORT}/health`,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
      stdout: 'ignore',
    },
    {
      name: 'web',
      command: 'node scripts/next.mjs start',
      env: WEB_ENV,
      url: WEB_URL,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
      stdout: 'ignore',
    },
  ],
});
