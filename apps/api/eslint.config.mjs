import { defineConfig } from 'eslint/config';
import base from '../../eslint.base.mjs';

const USE_DB_SERVICES =
  'Use DbService (withTenant/withUser) or GlobalDbService from db/index.js. The raw client has no tenant context.';

export default defineConfig(base, {
  files: ['src/**/*.ts'],
  ignores: ['src/db/**'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        paths: [{ name: 'pg', message: USE_DB_SERVICES }],
        patterns: [
          {
            group: ['drizzle-orm/node-postgres', 'drizzle-orm/node-postgres/*'],
            message: USE_DB_SERVICES,
          },
          { group: ['**/db/*', '!**/db/index.js'], message: USE_DB_SERVICES },
        ],
      },
    ],
  },
});
