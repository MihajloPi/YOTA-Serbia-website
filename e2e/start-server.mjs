// Starts the real server against a fresh e2e database (used by Playwright).
import { rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
for (const f of ['data/e2e.sqlite', 'data/e2e.sqlite-wal', 'data/e2e.sqlite-shm']) rmSync(f, { force: true });
const p = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server/src/index.ts'], { stdio: 'inherit', env: process.env });
p.on('exit', (c) => process.exit(c ?? 0));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => p.kill());