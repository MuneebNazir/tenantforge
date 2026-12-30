import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import type { IssuedInvitation } from '@tenantforge/shared';
import { newEmail, PASSWORD, SEED_PASSWORD, send, signUp, signUpWithWorkspace } from './support/api';
import { expectAccessible } from './support/accessibility';
import { sql } from './support/database';
import { invitationLinks } from './support/mailpit';
import { expireAccessToken, watchRefreshes } from './support/session';

/** Someone else's workspace, whose owner sends the invitations. */
let owner: APIRequestContext;

test.beforeEach(async ({ playwright, baseURL }) => {
  owner = await playwright.request.newContext({ baseURL });
  await signUpWithWorkspace(owner, 'Initrode');
});
test.afterEach(() => owner.dispose());

const invite = (email: string) =>
  send<IssuedInvitation>(owner, 'POST', '/invitations', { email, role: 'MEMBER' });

const workspaceName = (page: Page) => page.getByRole('button', { name: /^Workspace:/ });

test('2e: invites a new email, which signs up from the link in Mailpit and joins', async ({
  page,
  browser,
}) => {
  const email = newEmail('newcomer');
  // An admin of Acme sends it from the members page.
  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@acme.test');
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Members' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`${email} was invited.`)).toBeVisible();
  const [link] = await invitationLinks(page.request, email);

  // The invited person has a browser of their own.
  const context = await browser.newContext();
  const guest = await context.newPage();
  await guest.goto(link!);
  await expect(guest.getByRole('heading', { name: 'Join Acme' })).toBeVisible();
  await expect(guest.getByText('n***@example.test')).toBeVisible();
  await expect(guest.getByText('Member', { exact: true })).toBeVisible();
  await expectAccessible(guest);
  await guest.getByRole('link', { name: 'Create an account' }).click();
  await guest.getByLabel('Name').fill('New Comer');
  await guest.getByLabel('Email').fill(email);
  await guest.getByLabel('Password').fill(PASSWORD);
  await guest.getByRole('button', { name: 'Create account' }).click();

  await expect(guest).toHaveURL(link!);
  await guest.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(guest.getByText('Welcome to Acme.')).toBeVisible();
  await expect(workspaceName(guest)).toHaveAccessibleName(/Acme\s*Member/);
  await expect(guest.getByRole('cell', { name: 'Rocket Skates', exact: true })).toBeVisible();
  await context.close();
});

test('signs in on the way, also with an expired session', async ({ page, context }) => {
  const { email } = await signUp(page.request);
  await context.clearCookies();
  const { link } = await invite(email);
  await page.goto(link);
  await page.getByRole('link', { name: 'I have an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(link);

  const refreshes = watchRefreshes(context);
  await expireAccessToken(context);
  await page.reload();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  await expireAccessToken(context);
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(workspaceName(page)).toHaveAccessibleName(/Initrode/);
  expect(refreshes).toEqual([204, 204]);
});

test('explains the wrong account and lets them change it', async ({ page }) => {
  const wrong = await signUp(page.request, newEmail('wrong'));
  const { link } = await invite(newEmail('right'));
  await page.goto(link);
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(
    page.getByText(
      `You are signed in as ${wrong.email}, but this invitation was sent to r***@example.test.`,
    ),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Sign out and use another account' }).click();
  await expect(page).toHaveURL(link);
  await expect(page.getByRole('link', { name: 'Create an account' })).toBeVisible();
});

test('explains links that do not work', async ({ page }) => {
  const heading = (name: string) => page.getByRole('heading', { name });
  await page.goto('/invite/no-such-token');
  await expect(heading('This invitation does not exist')).toBeVisible();
  await expectAccessible(page);

  const expired = await invite(newEmail());
  await sql(`update invitations set expires_at = now() - interval '1 minute' where id = $1`, [
    expired.id,
  ]);
  await page.goto(expired.link);
  await expect(heading('This invitation has expired')).toBeVisible();

  const revoked = await invite(newEmail());
  await page.goto(revoked.link);
  await expect(heading('Join Initrode')).toBeVisible();
  await send(owner, 'DELETE', `/invitations/${revoked.id}`);
  await page.reload();
  await expect(heading('This invitation no longer works')).toBeVisible();

  // Used in another tab while this page was open.
  const { email } = await signUp(page.request);
  const used = await invite(email);
  await page.goto(used.link);
  await expect(page.getByRole('button', { name: 'Accept invitation' })).toBeEnabled();
  await send(page.request, 'POST', '/invitations/accept', { token: used.link.split('/').at(-1) });
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(heading('This invitation was already used')).toBeVisible();
});

test('tells someone who is already a member', async ({ page }) => {
  const { email } = await signUp(page.request);
  const first = await invite(email);
  await send(page.request, 'POST', '/invitations/accept', { token: first.link.split('/').at(-1) });
  // The API does not invite members, so this invitation is made by hand: the first one, reopened.
  await sql('update invitations set accepted_at = null where id = $1', [first.id]);
  await page.goto(first.link);
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(page.getByText('You are already a member of this workspace.')).toBeVisible();
  await page.getByRole('link', { name: 'Choose a workspace' }).click();
  await page.getByRole('button', { name: /Initrode/ }).click();
  await expect(workspaceName(page)).toHaveAccessibleName(/Initrode/);
});
