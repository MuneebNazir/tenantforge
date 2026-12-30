import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Client } from 'pg';
import { requireEnv } from '../../src/config/env-file.js';

/** Runs `fn` as tf_migrator, which sees every tenant: for arranging data and checking results. */
export async function asMigrator<T>(fn: (db: NodePgDatabase) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: requireEnv('MIGRATION_DATABASE_URL') });
  await client.connect();
  try {
    return await fn(drizzle(client));
  } finally {
    await client.end();
  }
}

export async function emptyDatabase(): Promise<void> {
  await asMigrator((db) => db.execute('truncate table users, tenants cascade'));
}
