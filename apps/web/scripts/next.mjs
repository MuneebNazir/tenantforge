// Runs the Next CLI with WEB_PORT from the root .env (Next itself only reads apps/web/.env*).
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}
process.env.PORT = process.env.WEB_PORT ?? '3100';

await import('next/dist/bin/next');
