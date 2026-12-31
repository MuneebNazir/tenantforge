import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { loadRootEnvFile, requireEnv } from '../config/env-file.js';

/*
 * Applies the migrations as tf_migrator: `pnpm db:migrate`, or `node dist/db/migrate.js` in the API's image.
 */
loadRootEnvFile();
const client = new Client({ connectionString: requireEnv('MIGRATION_DATABASE_URL') });
await client.connect();
try {
  await migrate(drizzle(client), {
    migrationsFolder: resolve(import.meta.dirname, '../../drizzle'),
  });
  console.log(`Migrations applied to ${client.database}.`);
} finally {
  await client.end();
}
