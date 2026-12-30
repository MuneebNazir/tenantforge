import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(import.meta.dirname, '../../../..');
export const API_DIR = resolve(REPO, 'apps/api');
export const SCREENSHOT_DIR = resolve(REPO, 'docs/screenshots');

const envFile = resolve(REPO, '.env');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

/** Looking up "localhost" can take 5 seconds on macOS. */
const required = (name: string) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. Copy .env.example to .env at the repository root.`);
  }
  return value.replace(/(?<=\/\/|@)localhost\b/, '127.0.0.1');
};

export const API_PORT = process.env.API_PORT || '4100';
export const WEB_PORT = process.env.WEB_PORT || '3100';
/** Not localhost, for the same reason. */
export const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;
export const MAILPIT_URL = required('TEST_MAILPIT_URL');
export const MIGRATION_DATABASE_URL = required('TEST_MIGRATION_DATABASE_URL');

const WEB_PROXY_SECRET = 'web-proxy-secret-for-browser-tests-0123456789';

/** What the web app runs with. The tests stand in for the one proxy in front of it. */
export const WEB_ENV = {
  WEB_PROXY_SECRET,
  WEB_TRUSTED_PROXY_HOPS: '1',
};

/**
 * What the API runs with: the test database and the test Redis, so the development data is left
 * alone, and tf_app as in production. Empty rate limits mean the real ones of each plan.
 */
export const API_ENV = {
  API_PORT,
  DATABASE_URL: required('TEST_DATABASE_URL'),
  REDIS_URL: required('TEST_REDIS_URL'),
  SMTP_URL: required('TEST_SMTP_URL'),
  JWT_SECRET: 'jwt-secret-for-browser-tests-0123456789',
  ALLOWED_ORIGINS: WEB_URL,
  WEB_URL,
  WEB_PROXY_SECRET,
  TRUST_PROXY_HOPS: '',
  REFRESH_COOKIE_PATH: '/api/auth',
  MAIL_FROM: 'TenantForge <no-reply@tenantforge.test>',
  RATE_LIMIT_FREE: '',
  RATE_LIMIT_PRO: '',
  RATE_LIMIT_WINDOW_MS: '',
  // Some tests count successes exactly; a busy machine must not let requests through uncounted.
  REDIS_DEADLINE_MS: '5000',
};
