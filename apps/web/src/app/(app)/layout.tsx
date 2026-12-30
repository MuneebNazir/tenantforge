import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { requireWorkspace } from '@/lib/server/api';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { user, memberships, tenant, role } = await requireWorkspace();
  return (
    <AppShell user={user} active={{ tenant, role }} memberships={memberships}>
      {children}
    </AppShell>
  );
}
