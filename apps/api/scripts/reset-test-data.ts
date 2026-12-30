import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import { Client } from 'pg';
import { requireEnv } from '../src/config/env-file.js';
import { seed } from './seed-data.js';

// Gives the browser tests a freshly seeded database and an empty Redis, rate limits included. It
// deletes everything first, so it reads no .env file and only accepts the test services.
const databaseUrl = requireEnv('MIGRATION_DATABASE_URL');
const redisUrl = requireEnv('REDIS_URL');
if (!new URL(databaseUrl).pathname.endsWith('_test')) {
  throw new Error('MIGRATION_DATABASE_URL must name a database ending in "_test".');
}
if (!/^\/[1-9]\d*$/.test(new URL(redisUrl).pathname)) {
  throw new Error('REDIS_URL must end in a database number other than 0, such as /1.');
}

const redis = new Redis(redisUrl);
const client = new Client({ connectionString: databaseUrl });
await client.connect();
try {
  const db = drizzle(client);
  await db.execute('delete from tenants; delete from users');
  await seed(db);
  await redis.flushdb();
} finally {
  redis.disconnect();
  await client.end();
}
