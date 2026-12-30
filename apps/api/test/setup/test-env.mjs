import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Looking up "localhost" can take 5 seconds on macOS, which is as long as a test may take.
const LOCALHOST = /(?<=\/\/|@)localhost\b/;

/**
 * Points the service URLs at the TEST_* values, so nothing in a test run can reach the development
 * database.
 */
export function useTestEnvironment() {
  const envFile = resolve(import.meta.dirname, '../../../../.env');
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  for (const [name, value] of Object.entries(process.env)) {
    if (name.startsWith('TEST_')) {
      process.env[name] = value.replace(LOCALHOST, '127.0.0.1');
    }
  }
  for (const name of ['DATABASE_URL', 'MIGRATION_DATABASE_URL', 'REDIS_URL', 'SMTP_URL']) {
    const value = process.env[`TEST_${name}`];
    if (!value) {
      throw new Error(`TEST_${name} is not set. Copy .env.example to .env at the repository root.`);
    }
    if (name.endsWith('DATABASE_URL') && !new URL(value).pathname.endsWith('_test')) {
      throw new Error(`TEST_${name} must name a database ending in "_test".`);
    }
    // Tests empty the Redis database they use. The API uses number 0.
    if (name === 'REDIS_URL' && !/^\/[1-9]\d*$/.test(new URL(value).pathname)) {
      throw new Error('TEST_REDIS_URL must end in a database number other than 0, such as /1.');
    }
    process.env[name] = value;
  }
  // Fixed values, so results do not depend on the developer's .env.
  Object.assign(process.env, {
    NODE_ENV: 'test',
    JWT_SECRET: 'jwt-secret-for-tests-only-0123456789',
    ALLOWED_ORIGINS: 'http://web.test,http://other-web.test',
    REFRESH_COOKIE_PATH: '/auth',
    WEB_URL: 'http://web.test',
    TRUST_PROXY_HOPS: '',
    WEB_PROXY_SECRET: '',
    MAIL_FROM: 'TenantForge <no-reply@tenantforge.test>',
    // Empty: the real plan limits, unless a test starts the app with others.
    RATE_LIMIT_FREE: '',
    RATE_LIMIT_PRO: '',
    RATE_LIMIT_WINDOW_MS: '',
    // Empty: 100 ms, as in production. Tests that count exactly start the app with EXACT_COUNTS.
    REDIS_DEADLINE_MS: '',
  });
}
