import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { Invitation, IssuedInvitation, Role } from '@tenantforge/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { hashSecretToken } from '../../src/auth/secret-token.js';
import { invitations, memberships } from '../../src/db/schema.js';
import { AppLogger } from '../../src/logging/app-logger.js';
import { type Agent, startApp, switchTo, type TestApp } from '../helpers/app.js';
import {
  addTenant,
  asMigrator,
  auditEntries,
  emptyDatabase,
  raceForLock,
  rolesIn,
} from '../helpers/database.js';

const GUEST = 'guest@example.test';

describe('invitations', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(async () => {
    await emptyDatabase();
    t.mailbox.mails.length = 0;
    t.mailbox.failing = false;
  });
  afterAll(() => t.app.close());

  /** A tenant whose creator has this role and is signed in to it. */
  async function workspace(role: Role = 'OWNER') {
    const inviter = await t.signUp(`${role.toLowerCase()}@example.test`);
    const tenant = await addTenant('Acme', { [inviter.userId]: role });
    await switchTo(inviter.agent, tenant);
    return { tenant, inviter };
  }

  /** The token in the link of the latest email. */
  function mailedToken(): string {
    const token = /http:\/\/web\.test\/invite\/([\w-]+)/.exec(t.mailbox.mails.at(-1)?.text ?? '')?.[1];
    if (!token) throw new Error('No invitation link was mailed');
    return token;
  }

  async function invite(agent: Agent, email = GUEST, role: Role = 'MEMBER') {
    const response = await agent.post('/invitations').send({ email, role }).expect(201);
    const { link, ...invitation } = response.body as IssuedInvitation;
    const token = mailedToken();
    expect(link).toBe(`http://web.test/invite/${token}`);
    return { invitation, token };
  }

  const accept = (agent: Agent, token: string) => agent.post('/invitations/accept').send({ token });
  const preview = (token: string) => request(t.url).get('/invitations/preview').query({ token });
  const expire = (id: string) =>
    asMigrator((db) =>
      db
        .update(invitations)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(invitations.id, id)),
    );

  describe('create', () => {
    it('emails a link and stores only the hash of its token, valid for 7 days', async () => {
      const { tenant, inviter } = await workspace();
      const response = await inviter.agent
        .post('/invitations')
        .send({ email: 'Guest@Example.TEST', role: 'ADMIN' });
      expect(response.status).toBe(201);
      expect(response.headers['cache-control']).toBe('no-store');
      const { link, ...invitation } = response.body as IssuedInvitation;
      expect(invitation).toEqual({
        id: expect.any(String),
        email: GUEST,
        role: 'ADMIN',
        invitedBy: inviter.userId,
        expiresAt: expect.any(String),
        createdAt: expect.any(String),
      });
      const days = (Date.parse(invitation.expiresAt) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(6.99);
      expect(days).toBeLessThanOrEqual(7);

      expect(t.mailbox.mails).toHaveLength(1);
      expect(t.mailbox.mails[0]).toMatchObject({ to: GUEST, subject: 'Join Acme on TenantForge' });
      const token = mailedToken();
      expect(link).toBe(`http://web.test/invite/${token}`);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
      const [row] = await asMigrator((db) => db.select().from(invitations));
      expect(row?.tokenHash).toBe(hashSecretToken(token));

      const audit = await auditEntries(tenant.id);
      expect(audit).toEqual([
        {
          action: 'invitation.created',
          actorUserId: inviter.userId,
          targetId: invitation.id,
          metadata: { email: GUEST, role: 'ADMIN' },
        },
      ]);
      expect(JSON.stringify([invitation, audit])).not.toContain(token);
    });

    it('escapes the workspace name in the HTML', async () => {
      const { inviter } = await workspace();
      await inviter.agent.patch('/workspaces/current').send({ name: '<b>A&B</b>' }).expect(200);
      await invite(inviter.agent);
      expect(t.mailbox.mails[0]!.html).toContain('&lt;b&gt;A&amp;B&lt;/b&gt;');
    });

    // VERIFY 3d, together with the members test
    it('is refused to a MEMBER, as are listing, resending and revoking', async () => {
      const { tenant, inviter } = await workspace('MEMBER');
      const responses = [
        await inviter.agent.post('/invitations').send({ email: GUEST, role: 'MEMBER' }),
        await inviter.agent.get('/invitations'),
        await inviter.agent.post(`/invitations/${randomUUID()}/resend`),
        await inviter.agent.delete(`/invitations/${randomUUID()}`),
      ];
      for (const response of responses) {
        expect(response.status).toBe(403);
        expect(response.body).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
      }
      expect(t.mailbox.mails).toEqual([]);
      expect(await auditEntries(tenant.id)).toEqual([]);
    });

    it('lets only an OWNER invite as OWNER, or resend and revoke such an invitation', async () => {
      const owner = await t.signUp('owner@example.test');
      const admin = await t.signUp('admin@example.test');
      const tenant = await addTenant('Acme', { [owner.userId]: 'OWNER', [admin.userId]: 'ADMIN' });
      await switchTo(owner.agent, tenant);
      await switchTo(admin.agent, tenant);

      await invite(admin.agent, 'other@example.test', 'ADMIN');
      const { invitation } = await invite(owner.agent, GUEST, 'OWNER');
      const responses = [
        await admin.agent.post('/invitations').send({ email: 'x@example.test', role: 'OWNER' }),
        await admin.agent.post(`/invitations/${invitation.id}/resend`),
        await admin.agent.delete(`/invitations/${invitation.id}`),
      ];
      for (const response of responses) {
        expect(response.status).toBe(403);
      }
      await owner.agent.delete(`/invitations/${invitation.id}`).expect(204);
    });

    it('allows one pending invitation per email, also in parallel', async () => {
      const { inviter } = await workspace();
      const send = () => inviter.agent.post('/invitations').send({ email: GUEST, role: 'MEMBER' });
      const responses = await Promise.all([send(), send()]);
      expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
      expect((await send()).body).toMatchObject({ error: { code: 'INVITATION_PENDING' } });
      expect(t.mailbox.mails).toHaveLength(1);
    });

    it('replaces an expired invitation', async () => {
      const { inviter } = await workspace();
      const { invitation } = await invite(inviter.agent);
      await expire(invitation.id);
      const { invitation: second } = await invite(inviter.agent);
      expect((await inviter.agent.get('/invitations')).body).toEqual({ invitations: [second] });
    });

    it('refuses someone who is already a member', async () => {
      const { inviter } = await workspace();
      const response = await inviter.agent
        .post('/invitations')
        .send({ email: 'OWNER@example.test', role: 'MEMBER' });
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ error: { code: 'ALREADY_MEMBER' } });
    });

    it('reports a failed email and keeps the invitation, which can be resent', async () => {
      const { inviter } = await workspace();
      t.mailbox.failing = true;
      const response = await inviter.agent
        .post('/invitations')
        .send({ email: GUEST, role: 'MEMBER' });
      expect(response.status).toBe(502);
      expect(response.body).toMatchObject({ error: { code: 'EMAIL_NOT_SENT' } });

      t.mailbox.failing = false;
      const list = (await inviter.agent.get('/invitations')).body as { invitations: Invitation[] };
      await inviter.agent.post(`/invitations/${list.invitations[0]!.id}/resend`).expect(200);
      expect((await preview(mailedToken())).status).toBe(200);
    });
  });

  describe('list, resend and revoke', () => {
    it('lists the pending invitations of the active tenant only', async () => {
      const { inviter } = await workspace();
      const { invitation } = await invite(inviter.agent);
      const { invitation: revoked } = await invite(inviter.agent, 'other@example.test');
      await inviter.agent.delete(`/invitations/${revoked.id}`).expect(204);
      expect((await inviter.agent.get('/invitations')).body).toEqual({ invitations: [invitation] });

      const globex = await addTenant('Globex', { [inviter.userId]: 'OWNER' });
      await switchTo(inviter.agent, globex);
      expect((await inviter.agent.get('/invitations')).body).toEqual({ invitations: [] });
    });

    it('sends a new token on resend and invalidates the old one', async () => {
      const { tenant, inviter } = await workspace();
      const { invitation, token: oldToken } = await invite(inviter.agent, GUEST, 'ADMIN');
      const response = await inviter.agent.post(`/invitations/${invitation.id}/resend`);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ email: GUEST, role: 'ADMIN' });
      expect(response.headers['cache-control']).toBe('no-store');
      const newToken = mailedToken();
      expect((response.body as IssuedInvitation).link).toBe(`http://web.test/invite/${newToken}`);
      expect(newToken).not.toBe(oldToken);

      const guest = await t.signUp(GUEST);
      expect((await accept(guest.agent, oldToken)).status).toBe(410);
      expect((await accept(guest.agent, newToken)).status).toBe(200);
      expect((await rolesIn(tenant.id))[guest.userId]).toBe('ADMIN');
    });

    it('gives the link only in the answers to create and resend, and never logs it', async () => {
      const { tenant, inviter } = await workspace();
      const written: string[] = [];
      Logger.overrideLogger(new AppLogger());
      for (const stream of [process.stdout, process.stderr]) {
        jest.spyOn(stream, 'write').mockImplementation((chunk) => {
          written.push(String(chunk));
          return true;
        });
      }
      const tokens: string[] = [];
      try {
        const { invitation, token } = await invite(inviter.agent);
        const response = await inviter.agent.post(`/invitations/${invitation.id}/resend`).expect(200);
        const resent = response.body as IssuedInvitation;
        tokens.push(token, resent.link.split('/').at(-1)!);
        // A failure is logged, so it shows that the output is being captured.
        t.mailbox.failing = true;
        const failed = await inviter.agent.post(`/invitations/${resent.id}/resend`).expect(502);
        expect(failed.text).not.toContain('/invite/');
      } finally {
        jest.restoreAllMocks();
        Logger.overrideLogger(false);
      }
      expect(written.join('')).toContain('Could not email invitation');
      expect(written.join('')).not.toContain('/invite/');

      const list = await inviter.agent.get('/invitations').expect(200);
      const { invitations: pending } = list.body as { invitations: Invitation[] };
      expect(Object.keys(pending[0]!).sort()).toEqual(
        ['createdAt', 'email', 'expiresAt', 'id', 'invitedBy', 'role'],
      );
      const stored = JSON.stringify([list.body, await auditEntries(tenant.id)]);
      for (const token of tokens) {
        expect(written.join('')).not.toContain(token);
        expect(stored).not.toContain(token);
      }
    });

    it('refuses to resend or revoke one that is no longer pending', async () => {
      const { inviter } = await workspace();
      const { invitation } = await invite(inviter.agent);
      await inviter.agent.delete(`/invitations/${invitation.id}`).expect(204);
      for (const response of [
        await inviter.agent.delete(`/invitations/${invitation.id}`),
        await inviter.agent.post(`/invitations/${invitation.id}/resend`),
      ]) {
        expect(response.status).toBe(409);
        expect(response.body).toMatchObject({ error: { code: 'INVITATION_NOT_PENDING' } });
      }
    });

    it("answers 404 for another tenant's invitation and leaves it alone", async () => {
      const { inviter } = await workspace();
      const { invitation, token } = await invite(inviter.agent);
      const outsider = await t.signUp('outsider@example.test');
      await switchTo(outsider.agent, await addTenant('Globex', { [outsider.userId]: 'OWNER' }));
      for (const response of [
        await outsider.agent.delete(`/invitations/${invitation.id}`),
        await outsider.agent.post(`/invitations/${invitation.id}/resend`),
      ]) {
        expect(response.status).toBe(404);
      }
      expect((await preview(token)).status).toBe(200);
    });
  });

  describe('preview', () => {
    it('shows the tenant, the role and a masked email without a login', async () => {
      const { inviter } = await workspace();
      const { token } = await invite(inviter.agent, GUEST, 'ADMIN');
      const response = await preview(token);
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        tenantName: 'Acme',
        role: 'ADMIN',
        email: 'g***@example.test',
      });
    });

    it('answers 404 for an unknown token and 410 for one that no longer works', async () => {
      const { inviter } = await workspace();
      expect((await preview('unknown')).status).toBe(404);
      const { invitation, token } = await invite(inviter.agent);
      await expire(invitation.id);
      expect((await preview(token)).status).toBe(410);
    });
  });

  describe('accept', () => {
    it('adds a user without any workspace, whatever the case of the email', async () => {
      const { tenant, inviter } = await workspace();
      const { invitation, token } = await invite(inviter.agent, 'GUEST@example.test', 'ADMIN');
      const guest = await t.signUp('Guest@Example.test');
      const response = await accept(guest.agent, token);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ tenant: { id: tenant.id, name: 'Acme' }, role: 'ADMIN' });
      expect((await rolesIn(tenant.id))[guest.userId]).toBe('ADMIN');
      expect((await auditEntries(tenant.id)).at(-1)).toEqual({
        action: 'invitation.accepted',
        actorUserId: guest.userId,
        targetId: invitation.id,
        metadata: { email: GUEST, role: 'ADMIN' },
      });
      await switchTo(guest.agent, tenant);
      await guest.agent.get('/members').expect(200);
    });

    it('needs a login', async () => {
      const { inviter } = await workspace();
      const { token } = await invite(inviter.agent);
      expect((await accept(t.browser(), token)).status).toBe(401);
    });

    // VERIFY 3h
    it('answers 403 to an account with another email, and the invitation still works', async () => {
      const { tenant, inviter } = await workspace();
      const { token } = await invite(inviter.agent);
      const other = await t.signUp('other@example.test');
      const response = await accept(other.agent, token);
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ error: { code: 'INVITATION_EMAIL_MISMATCH' } });
      expect(Object.keys(await rolesIn(tenant.id))).toEqual([inviter.userId]);
      const guest = await t.signUp(GUEST);
      expect((await accept(guest.agent, token)).status).toBe(200);
    });

    // VERIFY 3h
    it('answers 410 to a reused, an expired and a revoked token', async () => {
      const { tenant, inviter } = await workspace();
      const guest = await t.signUp(GUEST);

      const revoked = await invite(inviter.agent);
      await inviter.agent.delete(`/invitations/${revoked.invitation.id}`).expect(204);
      const expired = await invite(inviter.agent);
      await expire(expired.invitation.id);
      for (const [token, code] of [
        [revoked.token, 'INVITATION_REVOKED'],
        [expired.token, 'INVITATION_EXPIRED'],
      ] as const) {
        const response = await accept(guest.agent, token);
        expect(response.status).toBe(410);
        expect(response.body).toMatchObject({ error: { code } });
      }
      expect(Object.keys(await rolesIn(tenant.id))).toEqual([inviter.userId]);

      const used = await invite(inviter.agent);
      expect((await accept(guest.agent, used.token)).status).toBe(200);
      const again = await accept(guest.agent, used.token);
      expect(again.status).toBe(410);
      expect(again.body).toMatchObject({ error: { code: 'INVITATION_USED' } });
    });

    // VERIFY 3h
    it('creates one membership when accepted twice in parallel', async () => {
      const { tenant, inviter } = await workspace();
      const { invitation, token } = await invite(inviter.agent);
      const guest = await t.signUp(GUEST);
      const responses = await raceForLock(
        (tx) => tx.select().from(invitations).where(eq(invitations.id, invitation.id)).for('update'),
        [() => accept(guest.agent, token), () => accept(guest.agent, token)],
      );
      expect(responses.map((response) => response.status).sort()).toEqual([200, 410]);
      expect(await rolesIn(tenant.id)).toEqual({
        [inviter.userId]: 'OWNER',
        [guest.userId]: 'MEMBER',
      });
      const accepted = (await auditEntries(tenant.id)).filter(
        (entry) => entry.action === 'invitation.accepted',
      );
      expect(accepted).toHaveLength(1);
    });

    it('leaves an existing member and the invitation as they are', async () => {
      const { tenant, inviter } = await workspace();
      const { invitation, token } = await invite(inviter.agent, GUEST, 'OWNER');
      const guest = await t.signUp(GUEST);
      await asMigrator((db) =>
        db.insert(memberships).values({ tenantId: tenant.id, userId: guest.userId, role: 'MEMBER' }),
      );
      const response = await accept(guest.agent, token);
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ error: { code: 'ALREADY_MEMBER' } });
      expect((await rolesIn(tenant.id))[guest.userId]).toBe('MEMBER');
      expect((await inviter.agent.get('/invitations')).body).toEqual({ invitations: [invitation] });
    });
  });
});
