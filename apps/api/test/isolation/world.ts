import { randomUUID } from 'node:crypto';
import type { IssuedApiKey, IssuedInvitation, Project } from '@tenantforge/shared';
import { eq, sql } from 'drizzle-orm';
import { auditLog, usageRollups } from '../../src/db/schema.js';
import { minuteOf, startOf } from '../../src/usage/usage-buckets.js';
import { type Agent, createApiKey, switchTo, type TestApp } from '../helpers/app.js';
import {
  addTenant,
  asMigrator,
  emptyDatabase,
  setPlan,
  setRole,
  tenantTables,
} from '../helpers/database.js';

/** One tenant's side: who is signed in to it, and one row of every kind it can have. */
interface Side {
  id: string;
  owner: { agent: Agent; userId: string };
  second: { agent: Agent; userId: string };
  client: Agent;
  key: IssuedApiKey;
  project: Project;
  invitation: IssuedInvitation;
  auditId: string;
}

export interface World {
  acme: Side;
  globex: Side;
}

/** Acme and Globex, both with rows in every tenant table. With `dual`, Acme's owner owns Globex too. */
export async function createWorld(t: TestApp, dual: boolean): Promise<World> {
  await emptyDatabase();
  const acme = await createSide(t, 'Acme', 5);
  const globex = await createSide(t, 'Globex', 1_000_000, dual ? acme.owner.userId : undefined);
  return { acme, globex };
}

async function createSide(t: TestApp, name: string, calls: number, extraOwner?: string): Promise<Side> {
  const mail = (who: string) => `${who}@${name.toLowerCase()}.test`;
  const owner = await t.signUp(mail('owner'));
  const second = await t.signUp(mail('second'));
  const { id } = await addTenant(name, {
    [owner.userId]: 'OWNER',
    [second.userId]: 'OWNER',
    ...(extraOwner && { [extraOwner]: 'OWNER' }),
  });
  await setPlan(id, 'PRO');
  await setRole(id, second.userId, 'ADMIN');
  await switchTo(owner.agent, { id });
  await switchTo(second.agent, { id });

  const post = async <T>(path: string, body: object) =>
    (await owner.agent.post(path).send(body).expect(201)).body as T;
  const key = await createApiKey(owner.agent);
  const project = await post<Project>('/projects', { name: `${name} project` });
  const invitation = await post<IssuedInvitation>('/invitations', {
    email: mail('guest'),
    role: 'MEMBER',
  });
  const client = t.client(key.key);
  await client.get('/v1/ping').expect(200);
  const auditId = await asMigrator(async (db) => {
    await db.insert(usageRollups).values({
      tenantId: id,
      apiKeyId: key.id,
      bucketStart: startOf(minuteOf(new Date()) - 10),
      allowed: calls,
      blocked: calls,
    });
    const [entry] = await db.select().from(auditLog).where(eq(auditLog.tenantId, id));
    return entry!.id;
  });
  return { id, owner, second, client, key, project, invitation, auditId };
}

/** The column that says whose row it is. */
export const tenantColumn = (table: string) => (table === 'tenants' ? 'id' : 'tenant_id');

type Row = Record<string, unknown>;

/** Every row a tenant has, whole, by table. Read as the owner of the tables, whom RLS does not limit. */
export async function rowsOf(tenantId: string): Promise<Record<string, Row[]>> {
  const tables = await tenantTables();
  return asMigrator(async (db) => {
    const found: Record<string, Row[]> = {};
    for (const { name } of tables) {
      const { rows } = await db.execute<{ row: Row }>(
        sql`select to_jsonb(t) as row from ${sql.raw(name)} t
            where ${sql.raw(tenantColumn(name))} = ${tenantId} order by to_jsonb(t)::text`,
      );
      found[name] = rows.map(({ row }) => row);
    }
    return found;
  });
}

/** What only `mine` has: ids, names, emails, hashes. None of it may appear in the other's answers. */
export function secretsOf(mine: unknown, others: unknown): string[] {
  const known = new Set(strings(others));
  return [...new Set(strings(mine))].filter((text) => text.length >= 8 && !known.has(text));
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(strings) : [];
}

export const unknownId = () => randomUUID();
