import { hasPermission, type Invitation, type Member } from '@tenantforge/shared';
import type { Metadata } from 'next';
import { PageHeader } from '@/components/page-header';
import { getData, requireWorkspace } from '@/lib/server/api';
import { Invitations } from './invitations';
import { MembersTable } from './members-table';

export const metadata: Metadata = { title: 'Members' };

export default async function MembersPage() {
  const { user, role } = await requireWorkspace();
  const [{ members }, pending] = await Promise.all([
    getData<{ members: Member[] }>('/members'),
    hasPermission(role, 'invitations:read')
      ? getData<{ invitations: Invitation[] }>('/invitations')
      : null,
  ]);
  return (
    <>
      <PageHeader title="Members" description="Who can use this workspace, and what they may do." />
      <MembersTable members={members} userId={user.id} role={role} />
      {pending && <Invitations invitations={pending.invitations} role={role} />}
    </>
  );
}
