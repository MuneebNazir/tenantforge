import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { useTestEnvironment } from './test-env.mjs';

/** Brings tenantforge_test up to date once per run, through the same script as pnpm db:migrate. */
export default function globalSetup() {
  useTestEnvironment();
  const api = resolve(import.meta.dirname, '../..');
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
    cwd: api,
    env: { ...process.env, NODE_OPTIONS: '' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}
