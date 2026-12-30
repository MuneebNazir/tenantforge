import { defineConfig } from 'eslint/config';
import base from '../../eslint.base.mjs';

const USE_DB_SERVICES =
  'Use DbService (withTenant/withUser) or GlobalDbService from db/index.js. The raw client has no tenant context.';

const NO_TENANT_FROM_CLIENT =
  'Take input through @Body, @Query or @Param with a schema. The tenant comes from the RequestContext, never from the request.';
const REQUEST = '/^req(uest)?$/';
const UNCHECKED_PARTS = '/^(body|query|params|url|originalUrl)$/';
const TENANT = '/tenant|workspace/i';

export default defineConfig(base, {
  files: ['src/**/*.ts'],
  rules: {
    // test/tenant-input.test.ts checks what the handlers declare; this covers the raw request.
    'no-restricted-syntax': [
      'error',
      ...[
        `MemberExpression[object.name=${REQUEST}][property.name=${UNCHECKED_PARTS}]`,
        `VariableDeclarator[init.name=${REQUEST}] > ObjectPattern > Property[key.name=${UNCHECKED_PARTS}]`,
        `MemberExpression[object.property.name='headers'][property.value=${TENANT}]`,
        `CallExpression[callee.object.name=${REQUEST}] > Literal[value=${TENANT}]`,
      ].map((selector) => ({ selector, message: NO_TENANT_FROM_CLIENT })),
    ],
  },
}, {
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
