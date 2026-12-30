import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { type AuditLogPage, auditLogPageSchema } from '@tenantforge/shared';
import { auditLog } from '../../src/db/schema.js';
import { type Agent, startApp, switchTo, type TestApp } from '../helpers/app.js';
import { addTenant, asMigrator, auditEntries, emptyDatabase } from '../helpers/database.js';

describe('audit log', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(emptyDatabase);
  afterAll(() => t.app.close());

  async function read(agent: Agent, query = {}): Promise<AuditLogPage> {
    const response = await agent.get('/audit-log').query(query).expect(200);
    return auditLogPageSchema.parse(response.body);
  }

  it('shows each recorded action to OWNER and ADMIN, newest first, and not to MEMBER', async () => {
    const owner = await t.signUp('owner@example.test');
    const admin = await t.signUp('admin@example.test');
    const member = await t.signUp('member@example.test');
    const guest = await t.signUp('guest@example.test');
    const acme = await addTenant('Acme', {
      [owner.userId]: 'OWNER',
      [admin.userId]: 'ADMIN',
      [member.userId]: 'MEMBER',
    });
    for (const { agent } of [owner, admin, member]) await switchTo(agent, acme);

    const invite = async (email: string) =>
      (await owner.agent.post('/invitations').send({ email, role: 'MEMBER' }).expect(201))
        .body as { id: string };
    await owner.agent.patch('/workspaces/current').send({ name: 'Acme 2' }).expect(200);
    const { id } = await invite('nobody@example.test');
    await owner.agent.delete(`/invitations/${id}`).expect(204);
    await invite('guest@example.test');
    const token = t.mailbox.mails.at(-1)!.text.match(/invite\/([\w-]+)/)![1];
    await guest.agent.post('/invitations/accept').send({ token }).expect(200);
    await admin.agent.patch(`/members/${guest.userId}`).send({ role: 'ADMIN' }).expect(200);
    await owner.agent.delete(`/members/${guest.userId}`).expect(204);

    const page = await read(admin.agent);
    expect(page.nextCursor).toBeNull();
    expect(page.entries.map((entry) => [entry.action, entry.actor?.email])).toEqual([
      ['member.removed', 'owner@example.test'],
      ['member.role_changed', 'admin@example.test'],
      ['invitation.accepted', 'guest@example.test'],
      ['invitation.created', 'owner@example.test'],
      ['invitation.revoked', 'owner@example.test'],
      ['invitation.created', 'owner@example.test'],
      ['workspace.renamed', 'owner@example.test'],
    ]);
    expect(await read(owner.agent)).toEqual(page);
    expect((await member.agent.get('/audit-log')).status).toBe(403);
  });

  it('pages through entries without gaps, within the active tenant', async () => {
    const { agent, userId } = await t.signUp('owner@example.test');
    const acme = await addTenant('Acme', { [userId]: 'OWNER' });
    const globex = await addTenant('Globex', { [userId]: 'OWNER' });
    // One statement, so all entries of a tenant share a timestamp and only the id orders them.
    const entry = { actorUserId: userId, action: 'workspace.renamed' };
    await asMigrator(async (db) => {
      await db.insert(auditLog).values(Array.from({ length: 5 }, () => ({ ...entry, tenantId: acme.id })));
      await db.insert(auditLog).values({ ...entry, tenantId: globex.id });
    });
    await switchTo(agent, acme);

    const ids: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page = await read(agent, cursor ? { limit: 2, cursor } : { limit: 2 });
      expect(page.entries.length).toBeLessThanOrEqual(2);
      ids.push(...page.entries.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(ids).size).toBe(5);
    expect(ids).toHaveLength(5);

    await switchTo(agent, globex);
    expect((await read(agent)).entries).toHaveLength(1);
    expect((await read(agent, { cursor: ids[0] })).entries).toEqual([]);
    expect((await agent.get('/audit-log?limit=101')).status).toBe(400);
  });

  it('is written in the transaction of the action, so a failed action leaves no entry', async () => {
    const { agent, userId } = await t.signUp('owner@example.test');
    const acme = await addTenant('Acme', { [userId]: 'OWNER' });
    await switchTo(agent, acme);
    // Make every audit insert fail: the rename must then not happen either.
    await asMigrator((db) =>
      db.execute('alter table audit_log add constraint test_fail check (false) not valid'),
    );
    try {
      expect((await agent.patch('/workspaces/current').send({ name: 'New' })).status).toBe(500);
    } finally {
      await asMigrator((db) => db.execute('alter table audit_log drop constraint test_fail'));
    }
    expect((await agent.get('/auth/me')).body).toMatchObject({ activeTenant: { name: 'Acme' } });
    expect(await auditEntries(acme.id)).toEqual([]);
  });
});
