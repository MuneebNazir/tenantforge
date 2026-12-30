import { type AuditLogPage, hasPermission, type Member } from '@tenantforge/shared';
import type { Metadata } from 'next';
import { NoAccess } from '@/components/no-access';
import { getData, requireWorkspace } from '@/lib/server/api';
import { AuditLog } from './audit-log';

export const metadata: Metadata = { title: 'Audit log' };

export default async function AuditLogPageRoute() {
  const { role } = await requireWorkspace();
  if (!hasPermission(role, 'audit_log:read')) {
    return <NoAccess title="Audit log" />;
  }
  const [firstPage, { members }] = await Promise.all([
    getData<AuditLogPage>('/audit-log'),
    getData<{ members: Member[] }>('/members'),
  ]);
  return <AuditLog firstPage={firstPage} members={members} />;
}
