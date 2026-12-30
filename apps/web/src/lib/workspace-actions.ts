import type { WorkspaceMembership } from '@tenantforge/shared';
import { api } from './api';
import { flash } from './flash';
import { leavePage } from './leave-page';
import { announceSessionChange } from './session';

/**
 * Makes a workspace the active one and opens it with a full page load. That drops everything that
 * belongs to the previous one: the router's cache, component state and requests in progress.
 */
export async function openWorkspace(tenantId: string, message?: string): Promise<void> {
  const { tenant } = await api<WorkspaceMembership>('POST', '/auth/switch-tenant', {
    body: { tenantId },
    changesSession: true,
  });
  flash(message ?? `You are now in ${tenant.name}.`);
  announceSessionChange();
  await leavePage('/');
}

/** Ends the session, then loads `next`: the login page, or the page to stay on signed out. */
export async function signOut(next = '/login'): Promise<void> {
  await api('POST', '/auth/logout', { changesSession: true });
  announceSessionChange();
  await leavePage(next);
}
