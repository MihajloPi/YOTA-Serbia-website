import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:3200', trace: 'retain-on-failure' },
  webServer: {
    command: 'node e2e/start-server.mjs',
    url: 'http://localhost:3200/api/health',
    reuseExistingServer: false,
    timeout: 60000,
    env: { PORT: '3200', DB_PATH: './data/e2e.sqlite', SESSION_SECRET: 'e2e-secret', ADMIN_CALLSIGN: 'YU1ADM' },
  },
});