'use client';

import type { WorkspaceMembership } from '@tenantforge/shared';
import { CheckIcon, ChevronsUpDownIcon, PlusIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { ROLE_LABELS } from '@/lib/labels';
import { useAction } from '@/lib/use-action';
import { openWorkspace } from '@/lib/workspace-actions';
import { PlanBadge } from '../badges';
import { CreateWorkspaceDialog } from '../create-workspace-dialog';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';

interface WorkspaceSwitcherProps {
  active: WorkspaceMembership;
  memberships: WorkspaceMembership[];
}

export function WorkspaceSwitcher({ active, memberships }: WorkspaceSwitcherProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [creating, setCreating] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const { run, pending } = useAction();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            variant="outline"
            className="h-auto w-full justify-start gap-2 px-2.5 py-2 text-left whitespace-normal"
          >
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="sr-only">Workspace:</span>
              <span className="truncate">{active.tenant.name}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {ROLE_LABELS[active.role]}
              </span>
            </span>
            <PlanBadge plan={active.tenant.plan} />
            <ChevronsUpDownIcon className="text-muted-foreground" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          <div className="max-h-72 overflow-y-auto">
            {memberships.map(({ tenant, role }) => {
              const current = tenant.id === active.tenant.id;
              return (
                <DropdownMenuItem
                  key={tenant.id}
                  aria-current={current || undefined}
                  onSelect={() => {
                    if (!current) {
                      setOpening(tenant.name);
                      run(() => openWorkspace(tenant.id));
                    }
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{tenant.name}</span>
                  <span className="text-xs text-muted-foreground">{ROLE_LABELS[role]}</span>
                  <CheckIcon className={current ? '' : 'invisible'} aria-hidden />
                </DropdownMenuItem>
              );
            })}
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setCreating(true)}>
            <PlusIcon aria-hidden />
            Create workspace
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateWorkspaceDialog
        open={creating}
        onOpenChange={setCreating}
        returnFocusTo={triggerRef}
      />
      {/* The session already belongs to the new workspace, so the old one's data is covered. */}
      {pending && (
        <div className="fixed inset-0 z-100 grid place-items-center bg-background text-sm">
          <p role="status">Opening {opening}…</p>
        </div>
      )}
    </>
  );
}
