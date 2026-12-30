import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const envSchema = z.object({
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
});
export type Env = z.infer<typeof envSchema>;

// Same depth from src/config and dist/config.
const ROOT_ENV_FILE = resolve(import.meta.dirname, '../../../../.env');

/** Reads the root .env (real environment variables win over it) and validates the result. */
export function loadEnv(): Env {
  if (existsSync(ROOT_ENV_FILE)) {
    process.loadEnvFile(ROOT_ENV_FILE);
  }
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
