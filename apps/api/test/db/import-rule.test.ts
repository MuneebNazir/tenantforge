import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from '@jest/globals';

const api = resolve(import.meta.dirname, '../..');

/** Lints `code` as if it were the content of `filePath`; returns the rule ids that fired. */
function lint(filePath: string, code: string): (string | null)[] {
  const { stdout } = spawnSync(
    resolve(api, 'node_modules/.bin/eslint'),
    ['--stdin', '--stdin-filename', filePath, '--format', 'json'],
    { cwd: api, input: code, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } },
  );
  const [result] = JSON.parse(stdout) as { messages: { ruleId: string | null }[] }[];
  return (result?.messages ?? []).map((message) => message.ruleId);
}

// Each lint() call starts ESLint with type information, which can take seconds on a busy machine.
const TIMEOUT = 60_000;

describe('raw database client import rule', () => {
  it(
    'rejects the raw client, db internals and the drivers in feature code',
    () => {
      const code = [
        "export { RAW_DB } from './db/client.js';",
        "export { DbService } from './db/db.service.js';",
        "export { Pool } from 'pg';",
        "export { drizzle } from 'drizzle-orm/node-postgres';",
      ];
      expect(lint('src/main.ts', code.join('\n'))).toEqual(code.map(() => 'no-restricted-imports'));
    },
    TIMEOUT,
  );

  it(
    'allows the public db entry point, and anything inside src/db',
    () => {
      expect(lint('src/main.ts', "export { DbService } from './db/index.js';")).toEqual([]);
      expect(lint('src/db/db.module.ts', "export { RAW_DB } from './client.js';")).toEqual([]);
    },
    TIMEOUT,
  );
});
