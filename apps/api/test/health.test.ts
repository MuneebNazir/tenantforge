import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from '@jest/globals';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { healthResponseSchema } from '@tenantforge/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { ENV, type Env, loadEnv } from '../src/config/env.js';

describe('GET /health', () => {
  let app: INestApplication<Server>;

  /** Port 1 refuses connections, which stands in for a service that is down. */
  async function getHealth(overrides: Partial<Env> = {}) {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue({ ...loadEnv(), ...overrides })
      .compile();
    app = moduleRef.createNestApplication();
    // The failures are the point of these tests; keep them out of the output.
    Logger.overrideLogger(false);
    await app.init();
    const response = await request(app.getHttpServer()).get('/health');
    return { status: response.status, body: healthResponseSchema.parse(response.body) };
  }

  afterEach(() => app.close());

  it('returns 200 when Postgres and Redis are up', async () => {
    expect(await getHealth()).toEqual({
      status: 200,
      body: { status: 'ok', database: 'up', redis: 'up', rate_limit_skipped: 0 },
    });
  });

  it('returns 200, and says it is degraded, when only Redis is down', async () => {
    expect(await getHealth({ REDIS_URL: 'redis://127.0.0.1:1' })).toEqual({
      status: 200,
      body: { status: 'degraded', database: 'up', redis: 'down', rate_limit_skipped: 0 },
    });
  });

  it('returns 503 when Postgres is down', async () => {
    expect(await getHealth({ DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x' })).toEqual({
      status: 503,
      body: { status: 'error', database: 'down', redis: 'up', rate_limit_skipped: 0 },
    });
  });

  it('returns 503 when both are down', async () => {
    const env = { DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x', REDIS_URL: 'redis://127.0.0.1:1' };
    expect(await getHealth(env)).toEqual({
      status: 503,
      body: { status: 'error', database: 'down', redis: 'down', rate_limit_skipped: 0 },
    });
  });
});
