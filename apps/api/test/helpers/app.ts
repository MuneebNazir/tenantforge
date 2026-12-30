import 'reflect-metadata';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { ENV, type Env, loadEnv } from '../../src/config/env.js';

/** In ALLOWED_ORIGINS for tests; see setup/test-env.mjs. */
export const ORIGIN = 'http://web.test';
export const PASSWORD = 'correct horse battery';

/** The whole API listening on a free port, so requests can run in parallel. */
export async function startApp(env: Partial<Env> = {}) {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ENV)
    .useValue({ ...loadEnv(), ...env })
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<Server>>();
  await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  /** A browser: keeps cookies and sends Origin. */
  const browser = () => request.agent(url).set('Origin', ORIGIN);

  return {
    app,
    url,
    browser,
    /** Creates an account and returns a browser signed in to it. */
    async signUp(email: string) {
      const agent = browser();
      const response = await agent
        .post('/auth/signup')
        .send({ email, password: PASSWORD, name: email })
        .expect(201);
      return { agent, userId: (response.body as { user: { id: string } }).user.id };
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof startApp>>;
export type Agent = ReturnType<TestApp['browser']>;

/** The cookies a response sets, by name: the value and the rest of the header. */
export function cookiesOf(response: Response): Record<string, { value: string; attributes: string }> {
  const headers = (response.headers['set-cookie'] ?? []) as unknown as string[];
  return Object.fromEntries(
    headers.map((header) => {
      const [, name = '', value = '', attributes = ''] = /^([^=]+)=([^;]*);?\s*(.*)$/.exec(header) ?? [];
      return [name, { value, attributes }];
    }),
  );
}
