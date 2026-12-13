// Starts the real server against a fresh e2e database (used by Playwright).
// Mail is forced to the in-memory dev transport and .env is not read, so no real mail can ever be sent.
import { rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
for (const f of ['data/e2e.sqlite', 'data/e2e.sqlite-wal', 'data/e2e.sqlite-shm', 'data/e2e-gallery', 'data/e2e-logs']) rmSync(f, { force: true, recursive: true });
const env = {
  ...process.env,
  NO_DOTENV: '1', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', MAIL_DEV: 'true', RATE_LIMIT_RELAX: process.env.RATE_LIMIT_RELAX ?? '10',
  ADMIN_EMAIL: 'owner@example.org', GALLERY_DIR: './data/e2e-gallery', LOG_DIR: './data/e2e-logs',
};
const p = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server/src/index.ts'], { stdio: 'inherit', env });
p.on('exit', (c) => process.exit(c ?? 0));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => p.kill());
