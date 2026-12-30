import { Client } from 'pg';
import { MIGRATION_DATABASE_URL } from './env';

/** Runs SQL on the test database as its owner, for what cannot be reached through the API. */
export async function sql(text: string, values: unknown[] = []): Promise<void> {
  const client = new Client({ connectionString: MIGRATION_DATABASE_URL });
  await client.connect();
  try {
    await client.query(text, values);
  } finally {
    await client.end();
  }
}
