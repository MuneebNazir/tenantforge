import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { expect, it } from '@jest/globals';

const app = resolve(import.meta.dirname, '..');
const read = (path: string) => readFileSync(resolve(app, path), 'utf8');

it('.env.example has every variable that the web app reads', () => {
  const used = globSync('src/**/*.{ts,tsx}', { cwd: app })
    .flatMap((file) => [...read(file).matchAll(/\benv\.([A-Z][A-Z_]+)/g)])
    .map((match) => match[1]!);
  // API_PORT is a shortcut for local use, and the server itself reads PORT.
  const expected = new Set([...used.filter((name) => name !== 'API_PORT'), 'PORT']);
  expect(expected.size).toBeGreaterThan(3);
  expect(Object.keys(parseEnv(read('.env.example'))).sort()).toEqual([...expected].sort());
});
