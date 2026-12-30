import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Points DATABASE_URL, MIGRATION_DATABASE_URL and REDIS_URL at the TEST_* values, so nothing in
 * a test run can reach the development database.
 */
export function useTestEnvironment() {
  const envFile = resolve(import.meta.dirname, '../../../../.env');
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  for (const name of ['DATABASE_URL', 'MIGRATION_DATABASE_URL', 'REDIS_URL']) {
    const value = process.env[`TEST_${name}`];
    if (!value) {
      throw new Error(`TEST_${name} is not set. Copy .env.example to .env at the repository root.`);
    }
    if (name !== 'REDIS_URL' && !new URL(value).pathname.endsWith('_test')) {
      throw new Error(`TEST_${name} must name a database ending in "_test".`);
    }
    process.env[name] = value;
  }
}
