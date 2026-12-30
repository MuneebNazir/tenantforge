import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  type INestApplication,
  Logger,
  Module,
  Post,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DrizzleQueryError } from 'drizzle-orm';
import request from 'supertest';
import { z } from 'zod';
import { HttpModule } from '../src/http/http.module.js';

const schema = z.object({ name: z.string().min(2), age: z.number() });

@Controller()
class FailingController {
  @Get('coded')
  coded() {
    throw new ConflictException('Already taken', { errorCode: 'SLUG_TAKEN' });
  }

  @Get('uncoded')
  uncoded() {
    throw new ForbiddenException();
  }

  @Get('unexpected')
  unexpected() {
    throw new Error('internal detail');
  }

  @Get('query')
  query() {
    throw new DrizzleQueryError('select $1', ['secret-param'], new Error('connection lost'));
  }

  @Post('validated')
  validated(@Body({ schema }) body: z.infer<typeof schema>) {
    return body;
  }
}

@Module({ imports: [HttpModule], controllers: [FailingController] })
class FailingModule {}

describe('error responses', () => {
  let app: INestApplication<Server>;
  const log = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [FailingModule] }).compile();
    app = moduleRef.createNestApplication();
    Logger.overrideLogger({ log, warn: log, error: log });
    await app.init();
  });
  beforeEach(() => {
    log.mockClear();
  });
  afterAll(() => app.close());

  const get = (path: string) => request(app.getHttpServer()).get(path);
  const post = (body: string) =>
    request(app.getHttpServer())
      .post('/validated')
      .set('Content-Type', 'application/json')
      .send(body);

  it('uses the errorCode of an exception, or the name of its status', async () => {
    const coded = await get('/coded');
    expect(coded.status).toBe(409);
    expect(coded.body).toEqual({ error: { code: 'SLUG_TAKEN', message: 'Already taken' } });

    const uncoded = await get('/uncoded');
    expect(uncoded.status).toBe(403);
    expect(uncoded.body).toEqual({ error: { code: 'FORBIDDEN', message: 'Forbidden' } });
  });

  it('hides an unexpected error from the client and logs it', async () => {
    const response = await get('/unexpected');
    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong' },
    });
    expect(JSON.stringify(log.mock.calls)).toContain('internal detail');
  });

  it('logs a failed query without its parameters', async () => {
    expect((await get('/query')).status).toBe(500);
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain('connection lost');
    expect(logged).not.toContain('secret-param');
  });

  it('describes every validation problem', async () => {
    const response = await post('{"name":"x","age":"1"}');
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: {
        code: 'VALIDATION_FAILED',
        message: expect.stringMatching(/^name: .+; age: .+$/),
      },
    });
  });

  it('rejects a missing body, malformed JSON and an oversized body', async () => {
    const missing = await request(app.getHttpServer()).post('/validated');
    expect(missing.status).toBe(400);
    expect(missing.body).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });

    const malformed = await post('{"name":');
    expect(malformed.status).toBe(400);
    expect(malformed.body).toMatchObject({ error: { code: 'BAD_REQUEST' } });

    const oversized = await post(JSON.stringify({ name: 'x'.repeat(200_000) }));
    expect(oversized.status).toBe(413);
    expect(oversized.body).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
  });
});
