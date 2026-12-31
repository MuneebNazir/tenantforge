import { execFileSync } from 'node:child_process';
import { API_DIR, API_ENV, MIGRATION_DATABASE_URL } from './env';

/** Migrates the test database, empties it and seeds it, and clears the rate limits in its Redis. */
export default function globalSetup() {
  for (const script of ['src/db/migrate.ts', 'scripts/reset-test-data.ts']) {
    execFileSync(process.execPath, ['--import', 'tsx', script], {
      cwd: API_DIR,
      env: { ...process.env, MIGRATION_DATABASE_URL, REDIS_URL: API_ENV.REDIS_URL },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  }
}
