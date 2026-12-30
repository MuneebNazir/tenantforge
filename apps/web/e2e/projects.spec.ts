import { expect, test } from '@playwright/test';
import type { Project } from '@tenantforge/shared';
import { send, signUpWithWorkspace } from './support/api';
import { expectAccessible } from './support/accessibility';

test('creates, renames and deletes a project', async ({ page }) => {
  await signUpWithWorkspace(page.request);
  const name = page.getByRole('textbox', { name: 'Name' });
  await page.goto('/projects');
  await expect(page.getByText('No projects yet')).toBeVisible();

  await page.getByRole('button', { name: 'New project' }).click();
  await expect(name).toBeFocused();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(name).toHaveAccessibleDescription('Fill this in.');
  await name.fill('Stapler');
  await name.press('Enter');
  await expect(page.getByText('Stapler was created.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Stapler', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Rename Stapler' }).click();
  await expect(name).toHaveValue('Stapler');
  await name.fill('Red Stapler');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('cell', { name: 'Red Stapler', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Delete Red Stapler' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete Red Stapler?' });
  await expectAccessible(page);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Delete Red Stapler' })).toBeFocused();
  await page.getByRole('button', { name: 'Delete Red Stapler' }).click();
  await confirm.getByRole('button', { name: 'Delete project' }).click();
  await expect(page.getByText('Red Stapler was deleted.')).toBeVisible();
  await expect(page.getByText('No projects yet')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeFocused();
});

test('says so when a project is already gone, and updates the list', async ({ page }) => {
  await signUpWithWorkspace(page.request);
  const project = await send<Project>(page.request, 'POST', '/projects', { name: 'Ghost' });
  await page.goto('/projects');
  await page.getByRole('button', { name: 'Delete Ghost' }).click();
  await send(page.request, 'DELETE', `/projects/${project.id}`);
  await page.getByRole('button', { name: 'Delete project' }).click();
  await expect(page.getByText('Project not found.')).toBeVisible();
  await expect(page.getByText('No projects yet')).toBeVisible();
});

test('shows an error with a way to try again when the dashboard limit is reached', async ({
  page,
}) => {
  await signUpWithWorkspace(page.request);
  await page.goto('/projects');
  await expect(page.getByText('No projects yet')).toBeVisible();
  // The API allows a user 300 requests a minute.
  let blocked = false;
  while (!blocked) {
    const responses = await Promise.all(
      Array.from({ length: 50 }, () => page.request.get('/api/projects')),
    );
    blocked = responses.some((response) => response.status() === 429);
  }
  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'This page could not be loaded' })).toBeVisible();
  await expect(page.getByText('Too many requests. Wait a minute and try again.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});
