import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { ApiKey, IssuedApiKey, IssuedInvitation } from '@tenantforge/shared';
import { and, eq } from 'drizzle-orm';
import request, { type Response } from 'supertest';
import { hashSecretToken } from '../../src/auth/secret-token.js';
import { apiKeys, invitations, memberships, refreshTokens, tenants } from '../../src/db/schema.js';
import {
  type Agent,
  cookiesOf,
  createApiKey,
  ORIGIN,
  PASSWORD,
  startApp,
  switchTo,
  type TestApp,
} from '../helpers/app.js';
import {
  addTenant,
  asMigrator,
  auditEntries,
  emptyDatabase,
  type MigratorTx,
  raceForLock,
  rolesIn,
} from '../helpers/database.js';
import { RUNS } from './runs.js';

/*
 * raceForLock makes sure that the requests really overlap: it holds the row they all want to change,
 * waits until Postgres reports each of them as blocked, every one in its own connection, and only
 * then lets go. Without the lock or check under test they would all have read the old state by then.
 */
describe('races', () => {
  let t: TestApp;
  let ann: { agent: Agent; userId: string };
  let bob: { agent: Agent; userId: string };
  let acme: { id: string };

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(async () => {
    await emptyDatabase();
    ann = await t.signUp('ann@example.test');
    bob = await t.signUp('bob@example.test');
    acme = await addTenant('Acme', { [ann.userId]: 'OWNER', [bob.userId]: 'OWNER' });
    await switchTo(ann.agent, acme);
    await switchTo(bob.agent, acme);
  });
  afterAll(() => t.app.close());

  const statuses = (responses: Response[]) => responses.map(({ status }) => status).sort();

  describe('the last owner', () => {
    const ownerRows = (tx: MigratorTx) =>
      tx
        .select()
        .from(memberships)
        .where(and(eq(memberships.tenantId, acme.id), eq(memberships.role, 'OWNER')))
        .for('update');

    it.each([...RUNS, ...RUNS.map((run) => run + 10)])('one OWNER is left when two demote each other (run %d)', async () => {
      const demote = (actor: typeof ann, target: typeof ann) => () =>
        actor.agent.patch(`/members/${target.userId}`).send({ role: 'MEMBER' });
      const responses = await raceForLock(ownerRows, [demote(ann, bob), demote(bob, ann)]);
      expect(statuses(responses)).toEqual([200, 403]);
      expect(Object.values(await rolesIn(acme.id)).sort()).toEqual(['MEMBER', 'OWNER']);
      expect(await auditEntries(acme.id)).toHaveLength(1);
    });

    it.each(RUNS)('one OWNER is left when both leave (run %d)', async () => {
      const responses = await raceForLock(
        ownerRows,
        [ann, bob].map(({ agent }) => () => agent.post('/members/leave')),
      );
      expect(statuses(responses)).toEqual([204, 409]);
      expect(Object.values(await rolesIn(acme.id))).toEqual(['OWNER']);
    });
  });

  describe('invitations', () => {
    const invite = () =>
      ann.agent.post('/invitations').send({ email: 'guest@example.test', role: 'MEMBER' });

    it.each(RUNS)('accepted twice, one creates one membership (run %d)', async () => {
      const { id, link } = (await invite().expect(201)).body as IssuedInvitation;
      const token = link.split('/').at(-1);
      const guest = await t.signUp('guest@example.test');
      const accept = () => guest.agent.post('/invitations/accept').send({ token });
      const responses = await raceForLock(
        (tx) => tx.select().from(invitations).where(eq(invitations.id, id)).for('update'),
        [accept, accept],
      );
      expect(statuses(responses)).toEqual([200, 410]);
      expect(await rolesIn(acme.id)).toEqual({
        [ann.userId]: 'OWNER',
        [bob.userId]: 'OWNER',
        [guest.userId]: 'MEMBER',
      });
      const actions = (await auditEntries(acme.id)).map(({ action }) => action);
      expect(actions).toEqual(['invitation.created', 'invitation.accepted']);
    });

    it.each(RUNS)('sent twice, one is pending (run %d)', async () => {
      const mailsBefore = t.mailbox.mails.length;
      // Adding an invitation needs the row of its tenant.
      const responses = await raceForLock(
        (tx) => tx.select().from(tenants).where(eq(tenants.id, acme.id)).for('update'),
        [invite, invite],
      );
      expect(statuses(responses)).toEqual([201, 409]);
      expect(await asMigrator((db) => db.select().from(invitations))).toHaveLength(1);
      expect(t.mailbox.mails).toHaveLength(mailsBefore + 1);
    });
  });

  describe('refresh tokens', () => {
    const refresh = (token: string) =>
      request(t.url)
        .post('/auth/refresh')
        .set('Origin', ORIGIN)
        .set('Cookie', `tf_refresh=${token}`);
    const tokenOf = (response: Response) => cookiesOf(response).tf_refresh!.value;
    const newSession = async () =>
      tokenOf(
        await request(t.url)
          .post('/auth/login')
          .set('Origin', ORIGIN)
          .send({ email: 'ann@example.test', password: PASSWORD }),
      );
    const rowOf = (token: string) => (tx: MigratorTx) =>
      tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, hashSecretToken(token)))
        .for('update');
    /** The tokens of the session that `token` belongs to. */
    const familyOf = (token: string) =>
      asMigrator(async (db) => {
        const [row] = await db
          .select()
          .from(refreshTokens)
          .where(eq(refreshTokens.tokenHash, hashSecretToken(token)));
        return db.select().from(refreshTokens).where(eq(refreshTokens.familyId, row!.familyId));
      });

    it.each(RUNS)('used twice, one works once and the session ends (run %d)', async () => {
      const token = await newSession();
      const responses = await raceForLock(rowOf(token), [
        () => refresh(token),
        () => refresh(token),
      ]);
      expect(statuses(responses)).toEqual([204, 401]);
      const family = await familyOf(token);
      expect(family).toHaveLength(2);
      expect(family.filter(({ revokedAt }) => revokedAt === null)).toEqual([]);
    });

    it.each(RUNS)('a reuse during a rotation leaves nothing usable (run %d)', async () => {
      const first = await newSession();
      const second = tokenOf(await refresh(first));
      await raceForLock(rowOf(second), [() => refresh(second), () => refresh(first)]);
      const family = await familyOf(first);
      expect(family.length).toBeGreaterThanOrEqual(2);
      expect(family.filter(({ revokedAt }) => revokedAt === null)).toEqual([]);
    });
  });

  describe('API key rotation', () => {
    async function rotateInParallel(gracePeriodSeconds: number) {
      const old = await createApiKey(ann.agent);
      const responses = await raceForLock(
        (tx) => tx.select().from(apiKeys).where(eq(apiKeys.id, old.id)).for('update'),
        Array.from({ length: 5 }, () => () =>
          ann.agent.post(`/api-keys/${old.id}/rotate`).send({ gracePeriodSeconds }),
        ),
      );
      expect(statuses(responses)).toEqual([201, 409, 409, 409, 409]);
      const fresh = responses.find(({ status }) => status === 201)!.body as IssuedApiKey;
      const listed = (await ann.agent.get('/api-keys').expect(200)).body as { apiKeys: ApiKey[] };
      expect(listed.apiKeys).toHaveLength(2);
      return { old, fresh, active: listed.apiKeys.filter(({ status }) => status === 'active') };
    }
    const pingWith = async ({ key }: IssuedApiKey) => (await t.client(key).get('/v1/ping')).status;

    it.each(RUNS)('makes one new active key and the old one stops (run %d)', async () => {
      const { old, fresh, active } = await rotateInParallel(0);
      expect(active.map(({ id }) => id)).toEqual([fresh.id]);
      expect([await pingWith(fresh), await pingWith(old)]).toEqual([200, 401]);
    });

    it.each(RUNS)('makes one new key with a grace period too (run %d)', async () => {
      const { old, fresh, active } = await rotateInParallel(3600);
      expect(active.map(({ id }) => id)).toEqual([fresh.id, old.id]);
      expect([await pingWith(fresh), await pingWith(old)]).toEqual([200, 200]);
    });
  });
});
