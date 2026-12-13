import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['server/test/**/*.test.ts', 'web/src/**/*.test.ts'],
    environment: 'node',
    hookTimeout: 40000, // closing a server that just refused a multi-MB upload can be slow on a busy machine
    testTimeout: 30000,
    // Tests can never send real mail, even with a filled .env on the machine.
    env: { SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', MAIL_DEV: 'true', NO_DOTENV: '1' },
  },
});
