import { z } from 'zod';
import { loadRootEnvFile } from './env-file.js';

export const ENV = Symbol('ENV');

/** Marks the secrets in .env.example. They are public, so production refuses them. */
const LOCAL_SECRET_PREFIX = 'local_dev_';

const originList = z
  .string()
  .transform((value) => value.split(',').map((origin) => origin.trim()))
  .pipe(z.array(z.string().refine(isWebOrigin, 'Use http(s)://host[:port], without a path')));

/** Optional: a variable that is set to nothing counts as not set. */
const optionalCount = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.coerce.number().int().min(1).optional(),
);

const optionalSecret = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(32).optional(),
);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    /** Signs access tokens. Changing it makes every access token invalid. */
    JWT_SECRET: z.string().min(32),
    /** Origins, separated by commas, whose pages may send requests that change something. */
    ALLOWED_ORIGINS: originList,
    /** The path of /auth as the browser sees it, which a proxy in front of the API can change. */
    REFRESH_COOKIE_PATH: z.string().startsWith('/').default('/auth'),
    /** Where the dashboard is served, for links in emails. */
    WEB_URL: z.string().refine(isWebOrigin, 'Use http(s)://host[:port], without a path'),
    /**
     * How many proxies in front of the API add an address to X-Forwarded-For. 0 trusts none. Never
     * more than there are, or a client can choose its own address.
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(9).default(0),
    /** Lets the web app, which has the same value, say who is calling through it. */
    WEB_PROXY_SECRET: optionalSecret,
    SMTP_URL: z.url({ protocol: /^smtps?$/ }),
    MAIL_FROM: z.string().min(1),
    /** These replace the plan limits of /v1 in packages/shared, and their 60-second window. */
    RATE_LIMIT_FREE: optionalCount,
    RATE_LIMIT_PRO: optionalCount,
    RATE_LIMIT_WINDOW_MS: optionalCount,
    /**
     * For tests that count requests exactly: how long a request waits for Redis, instead of 100 ms.
     * On a slow machine Redis can take longer, and a request that is let through is not counted.
     */
    REDIS_DEADLINE_MS: optionalCount,
  })
  .refine(
    (env) => env.NODE_ENV !== 'production' || !env.JWT_SECRET.startsWith(LOCAL_SECRET_PREFIX),
    { path: ['JWT_SECRET'], message: 'Set a private value: the one in .env.example is public' },
  )
  .refine((env) => env.NODE_ENV !== 'production' || env.REDIS_DEADLINE_MS === undefined, {
    path: ['REDIS_DEADLINE_MS'],
    message: 'Only for tests: production waits 100 ms',
  });
export type Env = z.infer<typeof envSchema>;

/** Reads and validates the API's environment. */
export function loadEnv(): Env {
  loadRootEnvFile();
  return parseEnv(process.env);
}

function isWebOrigin(value: string): boolean {
  return /^https?:/.test(value) && URL.canParse(value) && new URL(value).origin === value;
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
