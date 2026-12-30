import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

/*
 * The raw client. Queries made with it have no tenant context, so only files in src/db may
 * import this module (enforced by no-restricted-imports in eslint.config.mjs).
 */

export const PG_POOL = Symbol('PG_POOL');
export const RAW_DB = Symbol('RAW_DB');

export function createPool(connectionString: string, max = 10): Pool {
  return new Pool({ connectionString, max, connectionTimeoutMillis: 5_000 });
}

export function createRawDb(pool: Pool) {
  return drizzle(pool, { schema });
}

export type RawDb = ReturnType<typeof createRawDb>;
export type Tx = Parameters<Parameters<RawDb['transaction']>[0]>[0];
