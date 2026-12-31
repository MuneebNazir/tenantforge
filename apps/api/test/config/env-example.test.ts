import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv as parseFile } from 'node:util';
import { describe, expect, it } from '@jest/globals';
import { envSchema, parseEnv } from '../../src/config/env.js';

const read = (path: string) =>
  parseFile(readFileSync(resolve(import.meta.dirname, '../../../..', path), 'utf8'));
const keys = Object.keys(envSchema.shape);

describe('the examples of the environment', () => {
  it('have every variable of the API', () => {
    // The production one leaves out what production refuses.
    const production = keys.filter((key) => key !== 'REDIS_DEADLINE_MS');
    expect(Object.keys(read('apps/api/.env.example')).sort()).toEqual(production.sort());
    // NODE_ENV is left to the tools in development.
    const local = keys.filter((key) => key !== 'NODE_ENV');
    expect(Object.keys(read('.env.example'))).toEqual(expect.arrayContaining(local));
  });

  it('start the API locally as they are, and in production only with values of your own', () => {
    expect(() => parseEnv(read('.env.example'))).not.toThrow();
    expect(() => parseEnv({ ...read('.env.example'), NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);

    const production = read('apps/api/.env.example');
    // Every setting that only the person who deploys it can know is named as missing.
    const missing = 'DATABASE_URL REDIS_URL JWT_SECRET ALLOWED_ORIGINS WEB_URL SMTP_URL MAIL_FROM';
    for (const name of missing.split(' ')) {
      expect(() => parseEnv(production)).toThrow(`at ${name}`);
    }
    const env = parseEnv({
      ...production,
      DATABASE_URL: 'postgresql://tf_app:x@db.example.com:5432/tenantforge?sslmode=verify-full',
      REDIS_URL: 'rediss://default:x@redis.example.com:6379',
      JWT_SECRET: 'x'.repeat(48),
      ALLOWED_ORIGINS: 'https://app.example.com',
      WEB_URL: 'https://app.example.com',
      SMTP_URL: 'smtps://user:x@smtp.example.com:465',
      MAIL_FROM: 'TenantForge <no-reply@example.com>',
    });
    expect(env).toMatchObject({ NODE_ENV: 'production', REFRESH_COOKIE_PATH: '/api/auth' });
  });
});
