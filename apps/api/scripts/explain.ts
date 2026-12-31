import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { cpus, totalmem } from 'node:os';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { Redis } from 'ioredis';
import { Client, type Pool } from 'pg';
import { loadRootEnvFile, requireEnv } from '../src/config/env-file.js';

/*
 * pnpm db:explain. Shows how Postgres runs the queries of /v1 on a large database.
 *
 * It fills a database of its own, starts the built API on it as tf_app, calls it over HTTP with an API
 * key, and prints the plans that auto_explain reports for the statements the API really sent, with RLS
 * and the tenant setting in place. auto_explain also shows the query inside auth_find_api_key, which a
 * plain EXPLAIN hides. The database is dropped at the end. Development and test data are not touched.
 *
 * Needs the compose services, because only the superuser may load auto_explain.
 */
const DATABASE = 'tenantforge_explain';
const REDIS_DB = 9;
const TENANTS = 50;
const PROJECTS_PER_TENANT = 2_000;
const KEYS_PER_TENANT = 200;

loadRootEnvFile();
const migratorUrl = databaseUrl('MIGRATION_DATABASE_URL');
const appUrl = databaseUrl('DATABASE_URL');
const superuserUrl = new URL(migratorUrl);
superuserUrl.username = 'postgres';
superuserUrl.password = process.env.POSTGRES_PASSWORD || 'postgres_local';
superuserUrl.pathname = '/postgres';
// The superuser inside the new database.
const adminUrl = new URL(superuserUrl);
adminUrl.pathname = `/${DATABASE}`;
const redisUrl = new URL(requireEnv('REDIS_URL'));
redisUrl.pathname = `/${REDIS_DB}`;

const redis = new Redis(redisUrl.href);
if ((await redis.dbsize()) > 0) {
  throw new Error(`Redis database ${REDIS_DB} is not empty; it is needed for this script`);
}
const superuser = new Client({ connectionString: superuserUrl.href });
await superuser.connect();
// Fails if it exists: then another run is going on, or it is not this script's to drop.
await superuser.query(`CREATE DATABASE ${DATABASE} OWNER tf_migrator`);
try {
  const key = await fill();
  await superuser.query(
    `ALTER ROLE tf_app IN DATABASE ${DATABASE} SET session_preload_libraries = 'auto_explain'`,
  );
  for (const [name, value] of Object.entries({
    log_min_duration: '0',
    log_analyze: 'on',
    log_buffers: 'on',
    log_nested_statements: 'on',
    // To the client, which is this script.
    log_level: 'notice',
  })) {
    await superuser.query(
      `ALTER ROLE tf_app IN DATABASE ${DATABASE} SET auto_explain.${name} = '${value}'`,
    );
  }
  await explain(key);
} finally {
  await superuser.query(`DROP DATABASE ${DATABASE} WITH (FORCE)`);
  await superuser.end();
  await redis.flushdb();
  await redis.quit();
}

function databaseUrl(variable: string): string {
  const url = new URL(requireEnv(variable));
  url.pathname = `/${DATABASE}`;
  return url.href;
}

/** Migrates and fills the database. Returns the text of one API key. */
async function fill(): Promise<string> {
  const admin = new Client({ connectionString: adminUrl.href });
  await admin.connect();
  // The same rights as in docker/postgres/init.
  await admin.query(`
    REVOKE ALL ON DATABASE ${DATABASE} FROM PUBLIC;
    GRANT CONNECT ON DATABASE ${DATABASE} TO tf_app;
    REVOKE ALL ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO tf_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE tf_migrator IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tf_app;`);
  await admin.end();
  execFileSync(process.execPath, ['--import', 'tsx', 'src/db/migrate.ts'], {
    cwd: resolve(import.meta.dirname, '..'),
    env: { ...process.env, MIGRATION_DATABASE_URL: migratorUrl },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  const key = `tf_live_${randomBytes(32).toString('hex').slice(0, 43)}`;
  const migrator = new Client({ connectionString: migratorUrl });
  await migrator.connect();
  await migrator.query(`
    INSERT INTO users (email, password_hash, name) VALUES ('owner@example.test', '-', 'Owner');
    INSERT INTO tenants (name, slug, plan)
      SELECT 'Tenant ' || n, 'tenant-' || n, 'PRO' FROM generate_series(1, ${TENANTS}) n;
    INSERT INTO memberships (tenant_id, user_id, role) SELECT t.id, u.id, 'OWNER' FROM tenants t, users u;
    INSERT INTO api_keys (tenant_id, name, key_prefix, key_hash, scopes, created_by)
      SELECT t.id, 'Key ' || n, 'tf_live_', encode(sha256((t.id || '-' || n)::bytea), 'hex'),
             '{projects:read}', u.id
      FROM generate_series(1, ${KEYS_PER_TENANT}) n, tenants t, users u;
    -- One project per tenant in turn, as if all tenants were in use at once: a tenant's rows are spread
    -- over the whole table, which is the hard case for an index.
    INSERT INTO projects (tenant_id, name, created_by, created_at)
      SELECT t.id, 'Project ' || n, u.id, now() - n * interval '1 minute' - t.nr * interval '1 second'
      FROM generate_series(1, ${PROJECTS_PER_TENANT}) n,
           (SELECT id, row_number() OVER () AS nr FROM tenants) t, users u
      ORDER BY n, t.nr;`);
  await migrator.query(
    `INSERT INTO api_keys (tenant_id, name, key_prefix, key_hash, scopes, created_by)
     SELECT t.id, 'Used here', 'tf_live_', $1, '{projects:read,projects:write}', u.id
     FROM tenants t, users u WHERE t.slug = 'tenant-25'`,
    [createHash('sha256').update(key).digest('hex')],
  );
  await migrator.query('VACUUM ANALYZE');
  await migrator.end();
  return key;
}

async function explain(key: string): Promise<void> {
  const [machine] = cpus();
  const { rows } = await superuser.query<{ version: string }>('SELECT version()');
  console.log(`${machine?.model ?? 'Unknown CPU'}, ${Math.round(totalmem() / 2 ** 30)} GB`);
  console.log(rows[0]?.version);
  console.log(
    `${TENANTS} tenants, ${TENANTS * PROJECTS_PER_TENANT} projects, ${TENANTS * KEYS_PER_TENANT + 1} API keys`,
  );

  Object.assign(process.env, {
    DATABASE_URL: appUrl,
    REDIS_URL: redisUrl.href,
    RATE_LIMIT_PRO: '1000',
  });
  // The build, because tsx does not write the types that Nest reads from the constructors.
  const built = (path: string): Promise<unknown> =>
    import(new URL(`../dist/${path}`, import.meta.url).href);
  const { AppModule } = (await built('app.module.js')) as typeof import('../src/app.module.js');
  const { PG_POOL } = (await built('db/client.js')) as typeof import('../src/db/client.js');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error'] });
  const plans: string[] = [];
  app.get<Pool>(PG_POOL, { strict: false }).on('connect', (client) => {
    client.on('notice', ({ message }) => {
      if (message?.startsWith('duration:')) plans.push(message);
    });
  });
  await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  async function show(title: string, method: string, path: string, body?: object) {
    let text = '';
    let milliseconds = 0;
    // The last of five, when the tables are in memory and the connections are open.
    for (let i = 0; i < 5; i++) {
      plans.length = 0;
      const start = performance.now();
      const response = await fetch(url + path, {
        method,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        ...(body && { body: JSON.stringify(body) }),
      });
      text = await response.text();
      milliseconds = performance.now() - start;
      if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
    }
    console.log(`\n=== ${title}: ${method} ${path} (${milliseconds.toFixed(1)} ms over HTTP)`);
    for (const plan of plans.filter((plan) => !/set_config/.test(plan))) console.log(`\n${plan}`);
    return text;
  }

  let tenantId: string | undefined;
  try {
    const list = await show('List', 'GET', '/v1/projects');
    const { projects } = JSON.parse(list) as {
      projects: { id: string; tenantId: string }[];
    };
    if (projects.length !== PROJECTS_PER_TENANT) throw new Error(`Got ${projects.length} projects`);
    const id = projects[1_000]?.id ?? '';
    tenantId = projects[0]?.tenantId;
    await show('One project', 'GET', `/v1/projects/${id}`);
    await show('Rename', 'PATCH', `/v1/projects/${id}`, { name: 'Renamed' });
  } finally {
    await app.close();
  }
  await compare(tenantId);
}

/** Not queries of the API: the list again, as tf_app with a tenant set, to show what the indexes do. */
async function compare(tenantId: string | undefined): Promise<void> {
  const client = new Client({ connectionString: appUrl });
  const plans: string[] = [];
  client.on('notice', ({ message }) => plans.push(message ?? ''));
  await client.connect();
  const list = 'select * from projects where tenant_id = $1 order by created_at desc, id desc';
  const without = 'SET LOCAL enable_indexscan = off; SET LOCAL enable_bitmapscan = off;';
  try {
    for (const [title, settings, query] of [
      ['only the first 50', '', `${list} limit 50`],
      ['the list if it could use no index', without, list],
    ] as const) {
      for (let i = 0; i < 5; i++) {
        await client.query(`BEGIN; ${settings}`);
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        await client.query(query, [tenantId]);
        // The plan arrives when the statement is closed, which can be as late as here.
        await client.query('COMMIT');
      }
      const plan = plans.filter((text) => text.includes(query)).at(-1);
      console.log(`\n=== For comparison, not a query of the API: ${title}\n\n${plan}`);
    }
  } finally {
    await client.end();
  }
}
