import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { loadRootEnvFile, requireEnv } from '../src/config/env-file.js';

loadRootEnvFile();
const client = new Client({ connectionString: requireEnv('MIGRATION_DATABASE_URL') });
await client.connect();
try {
  await migrate(drizzle(client), {
    migrationsFolder: resolve(import.meta.dirname, '../drizzle'),
  });
  console.log(`Migrations applied to ${client.database}.`);
} finally {
  await client.end();
}
