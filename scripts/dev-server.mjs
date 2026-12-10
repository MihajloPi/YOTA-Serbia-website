// Development server: mail always goes to the console and the in-memory outbox, never to a real mailbox,
// even when .env holds SMTP credentials (variables set here win over .env). Use `npm start` for real mail.
import { spawn } from 'node:child_process';
const env = { ...process.env, SMTP_HOST: '', MAIL_DEV: 'true' };
const p = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'watch', 'server/src/index.ts'], { stdio: 'inherit', env });
p.on('exit', (c) => process.exit(c ?? 0));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => p.kill());
