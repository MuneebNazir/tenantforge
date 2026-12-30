import 'reflect-metadata';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { ENV, type Env, loadEnv } from '../../src/config/env.js';
import { type Mail, Mailer } from '../../src/mail/mailer.js';

/** In ALLOWED_ORIGINS for tests; see setup/test-env.mjs. */
export const ORIGIN = 'http://web.test';
export const PASSWORD = 'correct horse battery';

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

/** The whole API, plus any extra modules, on a free port so requests can run in parallel. */
export async function startApp(env: Partial<Env> = {}, extra: Type[] = []) {
  const mailbox = new MailboxMailer();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule, ...extra] })
    .overrideProvider(ENV)
    .useValue({ ...loadEnv(), ...env })
    .overrideProvider(Mailer)
    .useValue(mailbox)
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<Server>>();
  await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  /** A browser: keeps cookies and sends Origin. */
  const browser = () => request.agent(url).set('Origin', ORIGIN);

  return {
    app,
    url,
    mailbox,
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

/** Makes a tenant the active one, as the dashboard's workspace switcher does. */
export async function switchTo(agent: Agent, tenant: { id: string }): Promise<void> {
  await agent.post('/auth/switch-tenant').send({ tenantId: tenant.id }).expect(200);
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
