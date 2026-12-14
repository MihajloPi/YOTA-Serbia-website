import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3200',
    trace: 'retain-on-failure',
    locale: 'en-US',
    // The site opens in Serbian for everyone; tests that read English choose it like a visitor would.
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:3200', localStorage: [{ name: 'lang', value: 'en' }, { name: 'cookieNoticeSeen', value: '1' }] }] },
  },
  webServer: {
    command: 'node e2e/start-server.mjs',
    url: 'http://localhost:3200/api/health',
    reuseExistingServer: false,
    timeout: 60000,
    // e2e/start-server.mjs additionally forces the dev mail transport (in-memory outbox) and ignores .env.
    env: {
      PORT: '3200', DB_PATH: './data/e2e.sqlite', SESSION_SECRET: 'e2e-secret',
      SMTP_HOST: '', MAIL_DEV: 'true', NO_DOTENV: '1',
      WEB_ROOT: process.env.E2E_WEB_ROOT ?? '', RATE_LIMIT_RELAX: '1000', NODE_ENV: 'development', PUBLIC_URL: 'http://localhost:3200',
    },
  },
});
