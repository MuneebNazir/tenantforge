import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Same depth from src/config and dist/config.
const ROOT_ENV_FILE = resolve(import.meta.dirname, '../../../../.env');

/** Loads the root .env if there is one. Variables that are already set win over the file. */
export function loadRootEnvFile(): void {
  if (existsSync(ROOT_ENV_FILE)) {
    process.loadEnvFile(ROOT_ENV_FILE);
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. Copy .env.example to .env at the repository root.`);
  }
  return value;
}
