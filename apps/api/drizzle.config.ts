import { defineConfig } from 'drizzle-kit';

// Only used to generate SQL. scripts/migrate.ts applies it, as tf_migrator.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
