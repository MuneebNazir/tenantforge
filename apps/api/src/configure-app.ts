import type { NestExpressApplication } from '@nestjs/platform-express';
import { ENV, type Env } from './config/env.js';

/** Settings of the HTTP server itself, for main.ts and the tests alike. */
export function configureApp(app: NestExpressApplication): void {
  // A number of proxies, never `true`: that would take the address from the client.
  app.set('trust proxy', app.get<Env>(ENV).TRUST_PROXY_HOPS);
}
