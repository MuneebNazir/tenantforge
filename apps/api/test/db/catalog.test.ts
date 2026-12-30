import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Client } from 'pg';

/** Reads the Postgres catalogs, so tables added later are covered without touching this file. */
describe('database catalog, as tf_app', () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
  });

  afterAll(() => client.end());

  async function rows<T extends object>(query: string): Promise<T[]> {
    return (await client.query<T>(query)).rows;
  }

  // VERIFY 4f
  it('connects as tf_app, which owns nothing and cannot bypass RLS', async () => {
    const [role] = await rows(`
      SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
      FROM pg_roles WHERE rolname = current_user`);
    expect(role).toEqual({
      rolname: 'tf_app',
      rolsuper: false,
      rolbypassrls: false,
      rolcreatedb: false,
      rolcreaterole: false,
    });

    const memberOf = await rows(`
      SELECT roleid::regrole::text FROM pg_auth_members WHERE member = 'tf_app'::regrole`);
    expect(memberOf).toEqual([]);

    const owned = await rows(`
      SELECT relname FROM pg_class WHERE relowner = 'tf_app'::regrole
      UNION ALL SELECT proname FROM pg_proc WHERE proowner = 'tf_app'::regrole
      UNION ALL SELECT nspname FROM pg_namespace WHERE nspowner = 'tf_app'::regrole`);
    expect(owned).toEqual([]);
  });

  // VERIFY 4g
  it('has RLS and at least one policy on tenants and every table with a tenant_id', async () => {
    const tenantTables = await rows<{ name: string; rls: boolean; policies: number }>(`
      SELECT c.oid::regclass::text AS name,
             c.relrowsecurity AS rls,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p')
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND (
          (n.nspname = 'public' AND c.relname = 'tenants')
          OR EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
          )
        )
      ORDER BY 1`);

    // Guards against the query silently finding nothing.
    expect(tenantTables.map((table) => table.name)).toEqual(
      expect.arrayContaining(['tenants', 'memberships', 'projects']),
    );
    expect(tenantTables.filter((table) => !table.rls || table.policies === 0)).toEqual([]);
  });

  it('grants tf_app only row access in public, and nothing on the migrations table', async () => {
    const extra = await rows(`
      SELECT c.oid::regclass::text AS name, acl.privilege_type
      FROM pg_class c, aclexplode(c.relacl) acl
      WHERE acl.grantee IN (0, 'tf_app'::regrole)
        AND c.relnamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
        AND NOT (
          c.relnamespace = 'public'::regnamespace
          AND acl.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
        )`);
    expect(extra).toEqual([]);

    await expect(client.query('SELECT * FROM drizzle.__drizzle_migrations')).rejects.toThrow(
      'permission denied for schema drizzle',
    );
  });

  it('locks down every SECURITY DEFINER function', async () => {
    const functions = await rows(`
      SELECT p.proname AS name,
             p.proowner::regrole::text AS owner,
             p.proconfig AS config,
             (SELECT array_agg(acl.grantee::regrole::text ORDER BY 1)
              FROM aclexplode(p.proacl) acl
              WHERE acl.grantee <> p.proowner) AS grantees
      FROM pg_proc p
      WHERE p.prosecdef
        AND p.pronamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
      ORDER BY 1`);
    const locked = {
      owner: 'tf_migrator',
      config: ['search_path=pg_catalog, pg_temp'],
      grantees: ['tf_app'],
    };
    expect(functions).toEqual([
      { name: 'auth_find_api_key', ...locked },
      { name: 'auth_find_invitation', ...locked },
    ]);
  });
});
