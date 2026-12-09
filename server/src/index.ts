import { resolve } from 'node:path';
import { loadConfig } from './config';
import { buildApp } from './app';

const configPath = resolve(process.env.CONFIG_PATH ?? 'config/event.json');
const config = loadConfig(configPath);
const secret = process.env.SESSION_SECRET ?? '';
if (!secret || secret === 'change-me') {
  console.warn('WARNING: SESSION_SECRET is not set; using an insecure default. Set it in .env.');
}

const { app } = await buildApp({
  config,
  dbPath: resolve(process.env.DB_PATH ?? 'data/yota.sqlite'),
  secret: secret || 'insecure-dev-secret',
  adminCallsign: process.env.ADMIN_CALLSIGN || null,
  publicUrl: process.env.PUBLIC_URL,
  logger: true,
});

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: process.env.HOST ?? '0.0.0.0' });
app.log.info(`Event ${config.year}: ${config.callsigns.join(', ')} (${config.startUtc} .. ${config.endUtc})`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => void app.close().then(() => process.exit(0)));
}
