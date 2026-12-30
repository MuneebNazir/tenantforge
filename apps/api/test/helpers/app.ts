import 'reflect-metadata';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { API_KEY_SCOPES, type ApiKeyScope, type IssuedApiKey } from '@tenantforge/shared';
import request, { type Response } from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { ENV, type Env, loadEnv } from '../../src/config/env.js';
import { configureApp } from '../../src/configure-app.js';
import { type Mail, Mailer } from '../../src/mail/mailer.js';

/** In ALLOWED_ORIGINS for tests; see setup/test-env.mjs. */
export const ORIGIN = 'http://web.test';
export const PASSWORD = 'correct horse battery';

/**
 * For tests that count requests exactly. A request is let through uncounted if Redis takes longer
 * than 100 ms, which a busy machine can cause. That rule has tests of its own, with the real 100 ms.
 */
export const EXACT_COUNTS: Partial<Env> = { REDIS_DEADLINE_MS: 5_000 };

/** Keeps emails instead of sending them. */
export class MailboxMailer extends Mailer {
  readonly mails: Mail[] = [];
  failing = false;

  send(mail: Mail): Promise<void> {
    if (this.failing) {
      return Promise.reject(new Error('connection refused'));
    }
    this.mails.push(mail);
    return Promise.resolve();
  }
}

/**
 * The whole API, plus any extra modules, on a free port so requests can run in parallel. nestjs-cls
 * keeps state per process: after closing one app, others that were started before it stop working.
 */
export async function startApp(env: Partial<Env> = {}, extra: Type[] = []) {
  const mailbox = new MailboxMailer();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule, ...extra] })
    .overrideProvider(ENV)
    .useValue({ ...loadEnv(), ...env })
    .overrideProvider(Mailer)
    .useValue(mailbox)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication<Server>>();
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  let inFlight = 0;
  app.getHttpServer().on('request', (_request, response) => {
    inFlight++;
    response.on('close', () => inFlight--);
  });

  /** A browser: keeps cookies and sends Origin. */
  const browser = () => request.agent(url).set('Origin', ORIGIN);

  return {
    app,
    url,
    mailbox,
    /** Requests the API has received and not answered yet. */
    inFlight: () => inFlight,
    browser,
    /** A program: sends an API key, and neither cookies nor Origin. */
    client: (key: string) => request.agent(url).set('Authorization', `Bearer ${key}`),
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

/** Makes a tenant the active one, as the dashboard's workspace switcher does. */
export async function switchTo(agent: Agent, tenant: { id: string }): Promise<void> {
  await agent.post('/auth/switch-tenant').send({ tenantId: tenant.id }).expect(200);
}

/** Creates an API key in the active tenant, through the dashboard's route. */
export async function createApiKey(
  agent: Agent,
  scopes: ApiKeyScope[] = [...API_KEY_SCOPES],
): Promise<IssuedApiKey> {
  const response = await agent.post('/api-keys').send({ name: 'Test key', scopes }).expect(201);
  return response.body as IssuedApiKey;
}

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
