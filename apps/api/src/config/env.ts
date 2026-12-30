import { z } from 'zod';
import { loadRootEnvFile } from './env-file.js';

export const ENV = Symbol('ENV');

const envSchema = z.object({
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
});
export type Env = z.infer<typeof envSchema>;

/** Reads and validates the API's environment. */
export function loadEnv(): Env {
  loadRootEnvFile();
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
