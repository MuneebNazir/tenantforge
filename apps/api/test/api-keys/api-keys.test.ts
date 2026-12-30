import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { type ApiKey, apiKeySchema, type IssuedApiKey, issuedApiKeySchema } from '@tenantforge/shared';
import { eq } from 'drizzle-orm';
import { base62, generateApiKey } from '../../src/api-keys/api-key-token.js';
import { apiKeys, auditLog } from '../../src/db/schema.js';
import { type Agent, startApp, switchTo, type TestApp } from '../helpers/app.js';
import { addTenant, asMigrator, auditEntries, emptyDatabase, raceForLock } from '../helpers/database.js';

const HOUR = 3_600_000;

describe('API keys in the dashboard', () => {
  let t: TestApp;
  let owner: { agent: Agent; userId: string };
  let acme: { id: string };

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(async () => {
    await emptyDatabase();
    owner = await t.signUp('owner@example.test');
    acme = await addTenant('Acme', { [owner.userId]: 'OWNER' });
    await switchTo(owner.agent, acme);
  });
  afterAll(() => t.app.close());

  async function create(input: object = {}, agent = owner.agent): Promise<IssuedApiKey> {
    const response = await agent
      .post('/api-keys')
      .send({ name: 'CI', scopes: ['projects:read'], ...input })
      .expect(201);
    return issuedApiKeySchema.parse(response.body);
  }
  const rotate = (id: string, body?: object) => owner.agent.post(`/api-keys/${id}/rotate`).send(body);
  async function list(): Promise<ApiKey[]> {
    const response = await owner.agent.get('/api-keys').expect(200);
    return apiKeySchema.strict().array().parse((response.body as { apiKeys: unknown }).apiKeys);
  }
  const rowOf = async (id: string) =>
    (await asMigrator((db) => db.select().from(apiKeys).where(eq(apiKeys.id, id))))[0]!;
  const setExpiry = (id: string, expiresAt: Date) =>
    asMigrator((db) => db.update(apiKeys).set({ expiresAt }).where(eq(apiKeys.id, id)));

  // VERIFY 2
  it('shows the full key in the create response only, and stores its hash', async () => {
    const expiresAt = new Date(Date.now() + HOUR).toISOString();
    const response = await owner.agent
      .post('/api-keys')
      .send({ name: 'CI', scopes: ['projects:read', 'projects:write'], expiresAt });
    expect(response.status).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');
    const { key, ...shown } = issuedApiKeySchema.strict().parse(response.body);
    expect(shown).toMatchObject({
      name: 'CI',
      prefix: key.slice(0, 12),
      scopes: ['projects:read', 'projects:write'],
      status: 'active',
      rotatedFrom: null,
      lastUsedAt: null,
      expiresAt,
    });

    const row = await rowOf(shown.id);
    expect(row.keyHash).toBe(createHash('sha256').update(key).digest('hex'));
    expect(row).toMatchObject({ tenantId: acme.id, createdBy: owner.userId });

    // Nowhere else: not in the list, not in the audit log, not in any column.
    expect(await list()).toEqual([shown]);
    const listed = await owner.agent.get('/api-keys');
    const audit = await owner.agent.get('/audit-log');
    for (const text of [listed.text, audit.text, JSON.stringify(row)]) {
      expect(text).toContain(shown.prefix);
      expect(text).not.toContain(key.slice(12));
    }
    expect(listed.text).not.toContain(row.keyHash);
    expect(audit.text).not.toContain(row.keyHash);
  });

  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['MEMBER', false],
  ] as const)('lets %s manage keys: %s', async (role, allowed) => {
    const { agent, userId } = await t.signUp('someone@example.test');
    const globex = await addTenant('Globex', { [userId]: role });
    await switchTo(agent, globex);
    const existing = await asMigrator(async (db) => {
      const [row] = await db
        .insert(apiKeys)
        .values({
          tenantId: globex.id,
          name: 'Old',
          keyPrefix: 'tf_live_0000',
          keyHash: 'hash',
          scopes: ['projects:read'],
          createdBy: userId,
        })
        .returning();
      return row!;
    });
    const statuses = [
      (await agent.get('/api-keys')).status,
      (await agent.post('/api-keys').send({ name: 'CI', scopes: ['projects:read'] })).status,
      (await agent.post(`/api-keys/${existing.id}/rotate`)).status,
      (await agent.delete(`/api-keys/${existing.id}`)).status,
    ];
    expect(statuses).toEqual(allowed ? [200, 201, 201, 204] : [403, 403, 403, 403]);
  });

  it('refuses unknown scopes and an expiry in the past', async () => {
    for (const input of [
      { scopes: [] },
      { scopes: ['admin'] },
      { expiresAt: new Date(Date.now() - 1000).toISOString() },
    ]) {
      const response = await owner.agent
        .post('/api-keys')
        .send({ name: 'CI', scopes: ['projects:read'], ...input });
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    }
    expect(await list()).toEqual([]);
  });

  it('revokes a key once: a second time keeps the date and adds no audit entry', async () => {
    const { id, prefix } = await create();
    await owner.agent.delete(`/api-keys/${id}`).expect(204);
    const { revokedAt } = await rowOf(id);
    expect(await list()).toMatchObject([{ id, status: 'revoked' }]);

    await owner.agent.delete(`/api-keys/${id}`).expect(204);
    expect((await rowOf(id)).revokedAt).toEqual(revokedAt);
    const entries = await auditEntries(acme.id);
    expect(entries.map((entry) => entry.action)).toEqual(['api_key.created', 'api_key.revoked']);
    expect(entries[1]).toEqual({
      action: 'api_key.revoked',
      actorUserId: owner.userId,
      targetId: id,
      metadata: { name: 'CI', prefix },
    });
  });

  describe('rotation', () => {
    it('replaces the key, keeps its name, scopes and expiry, and revokes the old one', async () => {
      const expiresAt = new Date(Date.now() + HOUR).toISOString();
      const old = await create({ scopes: ['projects:write'], expiresAt });
      const response = await rotate(old.id);
      expect(response.status).toBe(201);
      expect(response.headers['cache-control']).toBe('no-store');
      const { key, ...fresh } = issuedApiKeySchema.parse(response.body);
      expect(key).not.toBe(old.key);
      expect(fresh).toMatchObject({
        name: 'CI',
        scopes: ['projects:write'],
        status: 'active',
        expiresAt,
        rotatedFrom: old.id,
      });
      expect(await list()).toEqual([fresh, expect.objectContaining({ id: old.id, status: 'revoked' })]);
      expect((await owner.agent.get('/api-keys')).text).not.toContain(key.slice(12));

      const entry = (await auditEntries(acme.id)).at(-1);
      expect(entry).toEqual({
        action: 'api_key.rotated',
        actorUserId: owner.userId,
        targetId: fresh.id,
        metadata: { name: 'CI', prefix: fresh.prefix, replaces: old.id, gracePeriodSeconds: 0 },
      });
    });

    it('keeps the old key for the grace period, unless it expires sooner', async () => {
      const unlimited = await create();
      const later = await create({ expiresAt: new Date(Date.now() + 2 * HOUR).toISOString() });
      const sooner = await create({ expiresAt: new Date(Date.now() + HOUR / 2).toISOString() });
      for (const { id } of [unlimited, later, sooner]) {
        const before = Date.now();
        await rotate(id, { gracePeriodSeconds: 3600 }).expect(201);
        const row = await rowOf(id);
        expect(row.revokedAt).toBeNull();
        if (id === sooner.id) {
          expect(row.expiresAt!.toISOString()).toBe(sooner.expiresAt);
        } else {
          expect(row.expiresAt!.getTime()).toBeGreaterThanOrEqual(before + HOUR);
          expect(row.expiresAt!.getTime()).toBeLessThanOrEqual(Date.now() + HOUR);
        }
      }
      // The new key gets the expiry the old one had before the rotation.
      const successor = (await list()).find((key) => key.rotatedFrom === later.id);
      expect(successor!.expiresAt).toBe(later.expiresAt);
    });

    it('refuses a revoked, expired or already rotated key', async () => {
      const revoked = await create();
      await owner.agent.delete(`/api-keys/${revoked.id}`).expect(204);
      const expired = await create();
      await setExpiry(expired.id, new Date(Date.now() - 1000));
      const rotated = await create();
      await rotate(rotated.id, { gracePeriodSeconds: 60 }).expect(201);
      const count = (await list()).length;

      for (const [{ id }, code] of [
        [revoked, 'API_KEY_NOT_ACTIVE'],
        [expired, 'API_KEY_NOT_ACTIVE'],
        [rotated, 'API_KEY_ALREADY_ROTATED'],
      ] as const) {
        const response = await rotate(id, { gracePeriodSeconds: 60 });
        expect(response.status).toBe(409);
        expect(response.body).toMatchObject({ error: { code } });
      }
      expect(await list()).toHaveLength(count);
    });

    it('refuses a grace period that is negative, fractional or longer than 7 days', async () => {
      const { id } = await create();
      for (const gracePeriodSeconds of [-1, 0.5, 604_801, '60']) {
        expect((await rotate(id, { gracePeriodSeconds })).status).toBe(400);
      }
      expect(await list()).toMatchObject([{ id, status: 'active' }]);
    });

    it.each([0, 3600])(
      'creates one new key from parallel rotations with a grace period of %d s',
      async (gracePeriodSeconds) => {
        const { id } = await create();
        const responses = await raceForLock(
          (tx) => tx.select().from(apiKeys).where(eq(apiKeys.id, id)).for('update'),
          Array.from({ length: 5 }, () => () => rotate(id, { gracePeriodSeconds })),
        );
        expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409, 409, 409]);
        expect((await list()).filter((key) => key.rotatedFrom === id)).toHaveLength(1);
      },
    );
  });

  it("answers 404 for another tenant's key, as for one that does not exist", async () => {
    const other = await t.signUp('other@example.test');
    const globex = await addTenant('Globex', { [other.userId]: 'OWNER' });
    await switchTo(other.agent, globex);
    const { id } = await create({}, other.agent);
    const before = await rowOf(id);
    for (const target of [id, randomUUID()]) {
      for (const response of [await rotate(target), await owner.agent.delete(`/api-keys/${target}`)]) {
        expect(response.status).toBe(404);
        expect(response.body).toEqual({
          error: { code: 'API_KEY_NOT_FOUND', message: 'API key not found' },
        });
      }
    }
    expect(await list()).toEqual([]);
    expect(await rowOf(id)).toEqual(before);
  });

  it('writes no key and no audit entry when either cannot be saved', async () => {
    const { id } = await create();
    await asMigrator((db) =>
      db.execute(`alter table audit_log add constraint test_fail check (action <> 'api_key.rotated')`),
    );
    try {
      expect((await rotate(id)).status).toBe(500);
    } finally {
      await asMigrator((db) => db.execute('alter table audit_log drop constraint test_fail'));
    }
    expect(await list()).toMatchObject([{ id, status: 'active' }]);
    expect(await asMigrator((db) => db.select().from(auditLog))).toHaveLength(1);
  });
});

describe('key generation', () => {
  it('writes 32 bytes as 43 base62 digits, without losing any', () => {
    expect(base62(Buffer.alloc(32))).toBe('0'.repeat(43));
    expect(base62(Buffer.from([...Array<number>(31).fill(0), 62]))).toBe(`${'0'.repeat(41)}10`);
    expect(base62(Buffer.alloc(32, 255))).toHaveLength(43);
  });

  it('makes a different key each time', () => {
    const keys = new Set(Array.from({ length: 1000 }, generateApiKey));
    expect(keys.size).toBe(1000);
    for (const key of keys) expect(key).toMatch(/^tf_live_[0-9A-Za-z]{43}$/);
  });
});
