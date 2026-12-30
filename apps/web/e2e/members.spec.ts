import { type APIRequestContext, expect, test } from '@playwright/test';
import type { IssuedInvitation, Role } from '@tenantforge/shared';
import {
  newEmail,
  SEED_PASSWORD,
  send,
  signUp,
  signUpWithWorkspace,
  switchTo,
} from './support/api';
import { expectAccessible } from './support/accessibility';
import { sql } from './support/database';
import { DEVICES } from './support/devices';
import { invitationLinks } from './support/mailpit';

/** A colleague with an account of their own, in the workspace that `owner` has open. */
async function addMember(
  owner: APIRequestContext,
  colleague: APIRequestContext,
  tenantId: string,
  role: Role,
  name: string,
) {
  const { email } = await signUp(colleague, newEmail(), name);
  const { link } = await send<IssuedInvitation>(owner, 'POST', '/invitations', { email, role });
  await send(colleague, 'POST', '/invitations/accept', { token: link.split('/').at(-1) });
  await switchTo(colleague, tenantId);
  return { email };
}

test('2d (members): a MEMBER sees who is there, but no invite form and no controls', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('member@acme.test');
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Members' }).click();
  await expect(page.getByRole('cell', { name: /owner@acme\.test/ })).toBeVisible();

  await expect(page.getByRole('button', { name: 'Send invitation' })).toHaveCount(0);
  await expect(page.getByText('Invite someone')).toHaveCount(0);
  await expect(page.getByText('Pending invitations')).toHaveCount(0);
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(0);
  await expectAccessible(page);
});

test('an owner changes a role and removes a member', async ({ page, playwright, baseURL }) => {
  const { tenant } = await signUpWithWorkspace(page.request);
  const colleague = await playwright.request.newContext({ baseURL });
  await addMember(page.request, colleague, tenant.id, 'MEMBER', 'Milton');
  await page.goto('/members');

  const role = page.getByRole('combobox', { name: 'Role of Milton' });
  await expect(role).toHaveValue('MEMBER');
  await role.focus();
  await role.selectOption('ADMIN');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(role).toHaveValue('MEMBER');
  await expect(role).toBeFocused();
  await role.selectOption('ADMIN');
  await expect(page.getByText('From Member to Admin.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Change role' }).click();
  await expect(page.getByText('Milton is now admin.')).toBeVisible();
  await expect(role).toHaveValue('ADMIN');
  await expect(role).toBeFocused();

  await page.getByRole('button', { name: 'Remove Milton' }).click();
  await page.getByRole('button', { name: 'Remove member' }).click();
  await expect(page.getByText('Milton was removed.')).toBeVisible();
  await expect(role).toHaveCount(0);
  expect((await colleague.get('/api/members')).status()).toBe(403);
  await colleague.dispose();
});

test('an admin cannot touch owners or themselves, or invite an owner', async ({
  page,
  playwright,
  baseURL,
}) => {
  const owner = await playwright.request.newContext({ baseURL });
  const member = await playwright.request.newContext({ baseURL });
  const { tenant } = await signUpWithWorkspace(owner);
  await addMember(owner, page.request, tenant.id, 'ADMIN', 'Ada');
  await addMember(owner, member, tenant.id, 'MEMBER', 'Milton');
  await send(owner, 'POST', '/invitations', { email: 'next-owner@example.test', role: 'OWNER' });
  await owner.dispose();
  await member.dispose();
  await page.goto('/members');

  await expect(page.getByRole('combobox', { name: /^Role of/ })).toHaveCount(1);
  const role = page.getByRole('combobox', { name: 'Role of Milton' });
  await expect(role.getByRole('option')).toHaveText(['Admin', 'Member']);
  await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(1);
  await expect(page.getByLabel('Role', { exact: true }).getByRole('option')).toHaveText([
    'Admin',
    'Member',
  ]);
  const ownerInvitation = page.getByRole('row', { name: /next-owner@example\.test/ });
  await expect(ownerInvitation).toBeVisible();
  await expect(ownerInvitation.getByRole('button')).toHaveCount(0);
});

test('invites, copies the link, resends and revokes', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await signUpWithWorkspace(page.request);
  await page.goto('/members');
  await expect(page.getByText('No pending invitations')).toBeVisible();

  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByLabel('Email')).toHaveAccessibleDescription(/Enter an email address/);
  const email = newEmail('guest');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Role', { exact: true }).selectOption('ADMIN');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`${email} was invited.`)).toBeVisible();
  await expectAccessible(page);

  const copy = page.getByRole('button', { name: `Copy link for ${email}` });
  await copy.click();
  await expect(page.getByText('Link copied.')).toBeVisible();
  expect([await clipboard()]).toEqual(await invitationLinks(page.request, email));

  // Inviting the same person twice.
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText('This email already has a pending invitation.')).toBeVisible();

  // The link is not stored anywhere, so later only resending gives one.
  await page.reload();
  await expect(page.getByRole('cell', { name: email, exact: true })).toBeVisible();
  await expect(copy).toHaveCount(0);
  await expect(page.getByText(/resend the invitation to get a\s+new link/)).toBeVisible();
  await page.getByRole('button', { name: `Resend to ${email}` }).click();
  await expect(page.getByText(`${email} has a new link.`, { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: `Resend to ${email}` })).toBeFocused();
  await copy.click();
  await expect.poll(clipboard).toBe((await invitationLinks(page.request, email, 2))[0]);

  await page.setViewportSize(DEVICES.phone);
  await expectAccessible(page);
  await page.getByRole('button', { name: `Revoke invitation of ${email}` }).click();
  await page.getByRole('button', { name: 'Revoke invitation', exact: true }).click();
  await expect(page.getByText('No pending invitations')).toBeVisible();
});

test('marks an invitation that has expired', async ({ page }) => {
  await signUpWithWorkspace(page.request);
  const { id } = await send<IssuedInvitation>(page.request, 'POST', '/invitations', {
    email: 'late@example.test',
    role: 'MEMBER',
  });
  await sql(`update invitations set expires_at = now() - interval '1 minute' where id = $1`, [id]);
  await page.goto('/members');
  await expect(page.getByRole('row', { name: /late@example\.test/ })).toContainText('Expired');
});
