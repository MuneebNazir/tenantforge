import { describe, expect, it } from '@jest/globals';
import { lint, LINT_TIMEOUT } from '../helpers/lint.js';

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
    LINT_TIMEOUT,
  );

  it(
    'allows the public db entry point, and anything inside src/db',
    () => {
      expect(lint('src/main.ts', "export { DbService } from './db/index.js';")).toEqual([]);
      expect(lint('src/db/db.module.ts', "export { RAW_DB } from './client.js';")).toEqual([]);
    },
    LINT_TIMEOUT,
  );
});
