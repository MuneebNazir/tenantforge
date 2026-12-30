import { inspect } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Controller, Get, Logger, Module, Req } from '@nestjs/common';
import { PROXY_SECRET_HEADER } from '@tenantforge/shared';
import type { Request } from 'express';
import request from 'supertest';
import { Public } from '../../src/context/access.js';
import { AppLogger, maskSecrets } from '../../src/logging/app-logger.js';
import { startApp, type TestApp } from '../helpers/app.js';

const KEY = `tf_live_${'Ab1'.repeat(14)}Z`;
const SECRETS = [KEY, 'session-jwt', 'refresh-secret', 'other-cookie', 'proxy-secret-value'];
const COOKIE = 'tf_access=session-jwt; tf_refresh=refresh-secret; other=other-cookie';

/** Logs a request in every way someone might while debugging. */
@Controller('careless')
class CarelessController {
  private readonly logger = new Logger('Careless');

  @Public('none')
  @Get()
  log(@Req() req: Request) {
    const { headers, rawHeaders, cookies } = req;
    this.logger.log(headers);
    this.logger.log('with params', { req: { headers, rawHeaders, cookies } });
    this.logger.warn(`headers: ${JSON.stringify(headers)}`);
    this.logger.warn(inspect(headers));
    this.logger.debug(`Authorization: ${headers.authorization}\nCookie: ${headers.cookie}`);
    this.logger.debug(`${PROXY_SECRET_HEADER}: ${String(headers[PROXY_SECRET_HEADER])}`);
    this.logger.error(new Error(`refused ${headers.authorization}`));
    this.logger.error('failed', new Error(`refused ${headers.cookie}`).stack);
    this.logger.log(req);
    throw new Error(`unexpected ${headers.authorization} ${headers.cookie}`);
  }
}

@Module({ controllers: [CarelessController] })
class CarelessModule {}

describe('log redaction', () => {
  let t: TestApp;
  const written: string[] = [];

  beforeAll(async () => {
    t = await startApp({}, [CarelessModule]);
    Logger.overrideLogger(new AppLogger());
    for (const stream of [process.stdout, process.stderr]) {
      jest.spyOn(stream, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        return true;
      });
    }
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await t.app.close();
  });

  it('keeps the Authorization and Cookie headers out of everything that is logged', async () => {
    const response = await request(t.url)
      .get('/careless')
      .set('Authorization', `Bearer ${KEY}`)
      .set('Cookie', COOKIE)
      .set(PROXY_SECRET_HEADER, 'proxy-secret-value');
    expect(response.status).toBe(500);

    const output = written.join('');
    // The rest of each entry is still there: nine deliberate ones and the error filter's.
    expect(output.match(/\[Careless\]/g)).toHaveLength(9);
    expect(output).toContain('[ErrorFilter]');
    expect(output).toContain('accept-encoding');
    expect(output).toContain('[REDACTED]');
    for (const secret of SECRETS) {
      expect(output).not.toContain(secret);
    }
  });

  it('leaves key prefixes and ordinary text alone', () => {
    for (const text of ['Revoked key tf_live_Ab1A', 'Login cookies were cleared', 'id=42; ok']) {
      expect(maskSecrets(text)).toBe(text);
    }
    expect(maskSecrets(`Revoked ${KEY} today`)).toBe('Revoked tf_live_[REDACTED] today');
  });
});
