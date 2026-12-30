import { drizzle } from 'drizzle-orm/node-postgres';
import { Client } from 'pg';
import { loadRootEnvFile, requireEnv } from '../src/config/env-file.js';
import { seed, SEED_PASSWORD } from './seed-data.js';

loadRootEnvFile();
if (process.env.NODE_ENV === 'production') {
  throw new Error('Refusing to seed: these accounts share a published password.');
}

const client = new Client({ connectionString: requireEnv('MIGRATION_DATABASE_URL') });
await client.connect();
try {
  await seed(drizzle(client));
  console.log(`Seeded ${client.database}. Every seeded user's password is ${SEED_PASSWORD}`);
} finally {
  await client.end();
}
