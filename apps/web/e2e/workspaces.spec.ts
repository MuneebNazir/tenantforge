import { expect, type Page, test } from '@playwright/test';
import {
  createWorkspace,
  PASSWORD,
  SEED_PASSWORD,
  send,
  signUp,
  signUpWithWorkspace,
  switchTo,
} from './support/api';
import { expectAccessible } from './support/accessibility';
import { DEVICES } from './support/devices';

const ACME_PROJECTS = ['Rocket Skates', 'Portable Hole', 'Giant Magnet'];
const GLOBEX_PROJECTS = ['Weather Machine', 'Hammock District', 'Cypress Creek'];

const switcher = (page: Page) => page.getByRole('button', { name: /^Workspace:/ });

async function expectProjects(page: Page, shown: string[], hidden: string[]) {
  for (const name of shown) {
    await expect(page.getByRole('cell', { name, exact: true })).toBeVisible();
  }
  for (const name of hidden) {
    await expect(page.getByText(name)).toHaveCount(0);
  }
}

test('2a: signs in to Acme, switches to Globex, and the projects change', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Email').fill('owner@acme.test');
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL('/projects');
  await expect(switcher(page)).toHaveAccessibleName(/Acme\s*Owner\s*Plan: Pro/);
  await expectProjects(page, ACME_PROJECTS, GLOBEX_PROJECTS);
  await expectAccessible(page);

  await switcher(page).click();
  await expect(page.getByRole('menuitem', { name: /Acme/ })).toHaveAttribute('aria-current', 'true');
  await page.getByRole('menuitem', { name: /Globex\s*Member/ }).click();
  await expect(page.getByText('You are now in Globex.')).toBeVisible();
  await expect(switcher(page)).toHaveAccessibleName(/Globex\s*Member\s*Plan: Free/);
  await expectProjects(page, GLOBEX_PROJECTS, ACME_PROJECTS);

  // Neither the back button nor the router brings the other workspace's data back.
  await page.goBack();
  await expect(switcher(page)).toHaveAccessibleName(/Globex/);
  await expectProjects(page, GLOBEX_PROJECTS, ACME_PROJECTS);
});

test('another tab follows when the workspace changes', async ({ page, context }) => {
  await signUpWithWorkspace(page.request, 'First');
  await createWorkspace(page.request, 'Second');
  await page.goto('/projects');
  const other = await context.newPage();
  await other.goto('/projects');
  await expect(switcher(other)).toHaveAccessibleName(/First/);
  await switcher(page).click();
  await page.getByRole('menuitem', { name: /Second/ }).click();
  await expect(switcher(page)).toHaveAccessibleName(/Second/);
  await expect(switcher(other)).toHaveAccessibleName(/Second/);
});

test('creates a workspace from the switcher and opens it', async ({ page }) => {
  await signUpWithWorkspace(page.request, 'First');
  await page.goto('/projects');
  await switcher(page).click();
  await page.getByRole('menuitem', { name: 'Create workspace' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create workspace' });
  await expect(dialog.getByLabel('Workspace name')).toBeFocused();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(switcher(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Create workspace' }).click();
  await dialog.getByRole('button', { name: 'Create workspace' }).click();
  await expect(dialog.getByLabel('Workspace name')).toHaveAccessibleDescription('Fill this in.');
  await dialog.getByLabel('Workspace name').fill('Second');
  await dialog.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByText('Second was created.')).toBeVisible();
  await expect(switcher(page)).toHaveAccessibleName(/Second\s*Owner\s*Plan: Free/);
  await expect(page.getByText('No projects yet')).toBeVisible();
});

test('someone removed from the open workspace can go to another', async ({ page, playwright, baseURL }) => {
  const { user } = await signUpWithWorkspace(page.request, 'Mine');
  // Someone else's workspace, joined through the API.
  const owner = await playwright.request.newContext({ baseURL });
  const { tenant } = await signUpWithWorkspace(owner, 'Theirs');
  const { link } = await send<{ link: string }>(owner, 'POST', '/invitations', {
    email: user.email,
    role: 'MEMBER',
  });
  await send(page.request, 'POST', '/invitations/accept', { token: link.split('/').at(-1) });
  await switchTo(page.request, tenant.id);
  await page.goto('/projects');
  await expect(switcher(page)).toHaveAccessibleName(/Theirs/);

  const { members } = (await (await owner.get('/api/members')).json()) as {
    members: { userId: string; email: string }[];
  };
  const { userId } = members.find(({ email }) => email === user.email)!;
  await send(owner, 'DELETE', `/members/${userId}`);
  await owner.dispose();

  // The page is still open; the next action finds out.
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill('Too late');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('You are no longer a member of this workspace.')).toBeVisible();
  await page.goto('/projects');
  await expect(page).toHaveURL('/workspaces');
  await expect(page.getByText(/no longer a member of the workspace you had open/)).toBeVisible();
  await expect(page.getByText('Theirs')).toHaveCount(0);
  await page.getByRole('button', { name: /Mine/ }).click();
  await expect(switcher(page)).toHaveAccessibleName(/Mine/);
});

test('works at phone width and with the keyboard', async ({ page }) => {
  await signUpWithWorkspace(page.request, 'A workspace with quite a long name, to see it wrap');
  await send(page.request, 'POST', '/projects', { name: 'X'.repeat(120) });
  await page.setViewportSize(DEVICES.phone);
  await page.goto('/projects');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Open menu' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: 'Projects' })).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Open menu' })).toBeFocused();
});

test('signs out from the user menu', async ({ page }) => {
  const { user } = await signUpWithWorkspace(page.request);
  await page.goto('/projects');
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/login');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/projects');
});

test('a new account without a workspace is asked to create one', async ({ page }) => {
  await signUp(page.request);
  await page.goto('/projects');
  await expect(page).toHaveURL('/workspaces');
  await expect(page.getByRole('heading', { name: 'Create your first workspace' })).toBeVisible();
});
