import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { DiscoveryModule } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DbService, type Tx } from '../../src/db/index.js';
import { startApp, type TestApp } from '../helpers/app.js';
import { asMigrator, tenantTables } from '../helpers/database.js';
import { routesOf } from '../helpers/routes.js';
import { CASES } from './cases.js';
import { createWorld, rowsOf, secretsOf, tenantColumn, unknownId, type World } from './world.js';

const TABLES = Object.keys(CASES);
const tableNames = async () => (await tenantTables()).map(({ name }) => name);

let t: TestApp;
beforeAll(async () => {
  t = await startApp({}, [DiscoveryModule]);
});
afterAll(() => t.app.close());

describe('the isolation cases', () => {
  it('cover every tenant table in the Postgres catalogs', async () => {
    expect(await tableNames()).toEqual([...TABLES].sort());
  });

  it('would notice a new tenant table', async () => {
    await asMigrator((db) => db.execute('create table new_feature (tenant_id uuid)'));
    try {
      expect(await tableNames()).toEqual([...TABLES, 'new_feature'].sort());
    } finally {
      await asMigrator((db) => db.execute('drop table new_feature'));
    }
  });

  it('cover every route that runs inside a tenant', () => {
    const inTenant = routesOf(t).filter(({ access }) =>
      ['member', 'permission', 'api_key'].includes(access!.kind),
    );
    const covered = new Set(Object.values(CASES).flatMap((cases) => cases.map(({ route }) => route)));
    expect([...covered].sort()).toEqual(inTenant.map(({ name }) => name).sort());
  });
});

// What counts is the active tenant, so being in both must make no difference.
describe.each([
  ['whose owner is only in Acme', false],
  ['whose owner owns Globex too', true],
])('Acme credentials, %s', (_name, dual) => {
  let w: World;
  let globexBefore: Awaited<ReturnType<typeof rowsOf>>;
  let secrets: string[];

  beforeAll(async () => {
    w = await createWorld(t, dual);
    globexBefore = await rowsOf(w.globex.id);
    secrets = secretsOf(globexBefore, await rowsOf(w.acme.id));
    for (const table of TABLES) expect([table, globexBefore[table]!.length]).not.toEqual([table, 0]);
    expect(secrets).toEqual(
      expect.arrayContaining([w.globex.id, w.globex.project.id, w.globex.key.prefix, 'guest@globex.test']),
    );
  });

  const cases = TABLES.flatMap((table) =>
    CASES[table]!.map((testCase) => {
      const kind = 'send' in testCase ? "a Globex id" : 'list' in testCase ? 'the list' : 'its own';
      return [table, testCase.route, kind, testCase] as const;
    }),
  );
  it.each(cases)('%s: %s, %s', async (_table, _route, _kind, testCase) => {
    let text: string;
    if ('send' in testCase) {
      const response = await testCase.send(w, testCase.id(w));
      expect(response.status).toBe(404);
      const unknown = await testCase.send(w, unknownId());
      expect([unknown.status, unknown.body]).toEqual([response.status, response.body]);
      text = response.text;
    } else if ('list' in testCase) {
      const response = await testCase.list(w);
      expect(response.status).toBe(200);
      expect(response.text).toContain(testCase.shows(w));
      text = response.text;
    } else {
      const response = await testCase.own(w);
      expect(response.status).toBe(testCase.status);
      testCase.check?.(response.body as never, w);
      text = response.text;
    }
    expect(secrets.filter((secret) => text.includes(secret))).toEqual([]);
    expect(await rowsOf(w.globex.id)).toEqual(globexBefore);
  });
});

describe('a query that forgets its WHERE, inside withTenant(Acme)', () => {
  let w: World;
  beforeEach(async () => {
    w = await createWorld(t, true);
  });

  const inAcme = <T>(fn: (tx: Tx) => Promise<T>) =>
    t.app.get(DbService).withTenant(w.acme.id, w.acme.owner.userId, fn);
  const RLS_VIOLATION = {
    cause: { code: '42501', message: expect.stringContaining('row-level security') },
  };

  it('runs as tf_app', async () => {
    const { rows } = await inAcme((tx) => tx.execute(sql`select current_user as role`));
    expect(rows).toEqual([{ role: 'tf_app' }]);
  });

  it.each(TABLES)('selects, updates and deletes only the rows of Acme in %s', async (name) => {
    const table = sql.raw(name);
    const column = sql.raw(tenantColumn(name));
    const acme = (await rowsOf(w.acme.id))[name]!;
    const globex = await rowsOf(w.globex.id);
    expect(acme.length).toBeGreaterThan(0);

    const selected = await inAcme((tx) =>
      tx.execute<{ row: object }>(
        sql`select to_jsonb(t) as row from ${table} t order by to_jsonb(t)::text`,
      ),
    );
    expect(selected.rows.map(({ row }) => row)).toEqual(acme);

    const updated = await inAcme((tx) =>
      tx.execute(sql`update ${table} set ${column} = ${column} returning ${column} as tenant`),
    );
    expect(updated.rows).toEqual(acme.map(() => ({ tenant: w.acme.id })));

    const deleted = await inAcme((tx) => tx.execute(sql`delete from ${table}`));
    expect(deleted.rowCount).toBe(acme.length);
    expect((await rowsOf(w.acme.id))[name]).toEqual([]);
    expect(await rowsOf(w.globex.id)).toEqual(globex);
  });

  it('renames only the projects of Acme', async () => {
    const globex = await rowsOf(w.globex.id);
    await inAcme((tx) => tx.execute(sql`update projects set name = 'Renamed'`));
    expect((await rowsOf(w.acme.id)).projects).toMatchObject([{ name: 'Renamed' }]);
    expect(await rowsOf(w.globex.id)).toEqual(globex);
  });

  it.each(TABLES)('cannot put a row into Globex in %s', async (name) => {
    const table = sql.raw(name);
    const globex = await rowsOf(w.globex.id);
    const copy = JSON.stringify(globex[name]![0]);
    await expect(
      inAcme((tx) =>
        tx.execute(sql`insert into ${table} select * from jsonb_populate_record(null::${table}, ${copy}::jsonb)`),
      ),
    ).rejects.toMatchObject(RLS_VIOLATION);
    await expect(
      inAcme((tx) =>
        tx.execute(sql`update ${table} set ${sql.raw(tenantColumn(name))} = ${w.globex.id}`),
      ),
    ).rejects.toMatchObject(RLS_VIOLATION);
    expect(await rowsOf(w.globex.id)).toEqual(globex);
  });
});
