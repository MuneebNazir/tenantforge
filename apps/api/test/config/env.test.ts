import { describe, expect, it } from '@jest/globals';
import { parseEnv } from '../../src/config/env.js';

const LOCAL_SECRET = 'local_dev_only_jwt_secret_never_use_in_production';
const valid = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://app:x@db/app',
  REDIS_URL: 'redis://redis',
  JWT_SECRET: 'a-private-value-of-at-least-32-characters',
  ALLOWED_ORIGINS: 'https://app.example.com, https://admin.example.com:8443',
  WEB_URL: 'https://app.example.com',
  SMTP_URL: 'smtps://user:x@smtp.example.com',
  MAIL_FROM: 'no-reply@example.com',
};

describe('environment', () => {
  it('accepts a complete production environment', () => {
    expect(parseEnv(valid)).toMatchObject({
      ALLOWED_ORIGINS: ['https://app.example.com', 'https://admin.example.com:8443'],
      REFRESH_COOKIE_PATH: '/auth',
    });
  });

  it('refuses a missing or short JWT_SECRET, without printing it', () => {
    expect(() => parseEnv({ ...valid, JWT_SECRET: undefined })).toThrow(/JWT_SECRET/);
    expect(() => parseEnv({ ...valid, JWT_SECRET: 'too-short' })).toThrow(/^(?!.*too-short).*JWT_SECRET/s);
  });

  it('refuses the JWT_SECRET from .env.example in production only', () => {
    expect(() => parseEnv({ ...valid, JWT_SECRET: LOCAL_SECRET })).toThrow(/JWT_SECRET/);
    expect(parseEnv({ ...valid, NODE_ENV: 'development', JWT_SECRET: LOCAL_SECRET })).toBeTruthy();
  });

  it('takes rate limits as whole numbers from 1, and treats an empty value as not set', () => {
    expect(parseEnv({ ...valid, RATE_LIMIT_FREE: '', RATE_LIMIT_WINDOW_MS: '2000' })).toMatchObject({
      RATE_LIMIT_FREE: undefined,
      RATE_LIMIT_WINDOW_MS: 2000,
    });
    for (const RATE_LIMIT_FREE of ['0', '-5', '1.5', 'many']) {
      expect(() => parseEnv({ ...valid, RATE_LIMIT_FREE })).toThrow(/RATE_LIMIT_FREE/);
    }
  });

  it('trusts no proxy unless told how many there are', () => {
    expect(parseEnv(valid)).toMatchObject({ TRUST_PROXY_HOPS: 0 });
    expect(parseEnv(valid).WEB_PROXY_SECRET).toBeUndefined();
    const empty = parseEnv({ ...valid, TRUST_PROXY_HOPS: '', WEB_PROXY_SECRET: '' });
    expect([empty.TRUST_PROXY_HOPS, empty.WEB_PROXY_SECRET]).toEqual([0, undefined]);
    expect(parseEnv({ ...valid, TRUST_PROXY_HOPS: '2' }).TRUST_PROXY_HOPS).toBe(2);
    for (const TRUST_PROXY_HOPS of ['true', '-1', '1.5', 'loopback']) {
      expect(() => parseEnv({ ...valid, TRUST_PROXY_HOPS })).toThrow(/TRUST_PROXY_HOPS/);
    }
    expect(() => parseEnv({ ...valid, WEB_PROXY_SECRET: 'too-short' })).toThrow(/WEB_PROXY_SECRET/);
  });

  it('waits 100 ms for Redis in production, whatever the environment says', () => {
    expect(parseEnv({ ...valid, REDIS_DEADLINE_MS: '' }).REDIS_DEADLINE_MS).toBeUndefined();
    expect(() => parseEnv({ ...valid, REDIS_DEADLINE_MS: '5000' })).toThrow(/REDIS_DEADLINE_MS/);
    const test = parseEnv({ ...valid, NODE_ENV: 'test', REDIS_DEADLINE_MS: '5000' });
    expect(test.REDIS_DEADLINE_MS).toBe(5000);
  });

  it.each(['', '*', 'app.example.com', 'https://app.example.com/', 'https://a.test/path'])(
    'refuses "%s" in ALLOWED_ORIGINS',
    (ALLOWED_ORIGINS) => {
      expect(() => parseEnv({ ...valid, ALLOWED_ORIGINS })).toThrow(/ALLOWED_ORIGINS/);
    },
  );
});
