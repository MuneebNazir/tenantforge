import { randomBytes } from 'node:crypto';
import { type APIRequestContext, expect } from '@playwright/test';
import type { IssuedApiKey, WorkspaceMembership } from '@tenantforge/shared';
import { WEB_URL } from './env';

export const SEED_PASSWORD = 'Password123!';
export const PASSWORD = 'correct horse battery';

/**
 * Sends a request through the web app as its pages do: with the cookies of `request` and an Origin.
 * `page.request` shares its cookies with the page.
 */
export async function send<T>(
  request: APIRequestContext,
  method: 'POST' | 'PATCH' | 'DELETE',
  path: string,
  data?: object,
): Promise<T> {
  const response = await request.fetch(`/api${path}`, {
    method,
    headers: { Origin: WEB_URL },
    ...(data && { data }),
  });
  const body = await response.text();
  expect(response.ok(), `${method} ${path}: ${response.status()} ${body}`).toBe(true);
  return (body ? JSON.parse(body) : undefined) as T;
}

/** An address nobody else in this run has. */
export const newEmail = (name = 'user') => `${name}-${randomBytes(4).toString('hex')}@example.test`;

/** Creates an account and signs it in. Unlike login, signup is not rate limited. */
export async function signUp(request: APIRequestContext, email = newEmail(), name = 'Test User') {
  await send(request, 'POST', '/auth/signup', { email, password: PASSWORD, name });
  return { email, name };
}

export async function createWorkspace(request: APIRequestContext, name: string) {
  const { tenant } = await send<WorkspaceMembership>(request, 'POST', '/workspaces', { name });
  return tenant;
}

export const switchTo = (request: APIRequestContext, tenantId: string) =>
  send(request, 'POST', '/auth/switch-tenant', { tenantId });

/** A new account that owns a new FREE workspace and has it open. */
export async function signUpWithWorkspace(request: APIRequestContext, workspace = 'Initech') {
  const user = await signUp(request);
  const tenant = await createWorkspace(request, workspace);
  await switchTo(request, tenant.id);
  return { user, tenant };
}

export const createApiKey = (request: APIRequestContext, name = 'Test key') =>
  send<IssuedApiKey>(request, 'POST', '/api-keys', { name, scopes: ['projects:read'] });
