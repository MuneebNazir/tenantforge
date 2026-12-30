'use client';

import type { WorkspaceMembership } from '@tenantforge/shared';
import { ChevronRightIcon } from 'lucide-react';
import { PlanBadge, RoleBadge } from '@/components/badges';
import { Button } from '@/components/ui/button';
import { useAction } from '@/lib/use-action';
import { openWorkspace } from '@/lib/workspace-actions';

interface WorkspaceListProps {
  memberships: WorkspaceMembership[];
  activeId: string | undefined;
}

export function WorkspaceList({ memberships, activeId }: WorkspaceListProps) {
  const { run, pending } = useAction();
  return (
    <ul className="grid gap-2" aria-label="Your workspaces">
      {memberships.map(({ tenant, role }) => (
        <li key={tenant.id}>
          <Button
            variant="outline"
            className="h-auto w-full justify-start gap-2 px-3 py-2.5 text-left whitespace-normal"
            disabled={pending}
            aria-current={tenant.id === activeId}
            onClick={() => run(() => openWorkspace(tenant.id))}
          >
            <span className="min-w-0 flex-1 wrap-anywhere">{tenant.name}</span>
            <RoleBadge role={role} />
            <PlanBadge plan={tenant.plan} />
            <ChevronRightIcon className="text-muted-foreground" aria-hidden />
          </Button>
        </li>
      ))}
    </ul>
  );
}
