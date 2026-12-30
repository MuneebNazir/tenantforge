'use client';

import type { User } from '@tenantforge/shared';
import { ChevronsUpDownIcon, LogOutIcon } from 'lucide-react';
import { useAction } from '@/lib/use-action';
import { signOut } from '@/lib/workspace-actions';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';

export function UserMenu({ user }: { user: User }) {
  const { run, pending } = useAction();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="h-auto w-full justify-start gap-2 px-2.5 py-2 text-left"
          disabled={pending}
        >
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="sr-only">Account:</span>
            <span className="truncate">{user.name}</span>
            <span className="truncate text-xs font-normal text-muted-foreground">{user.email}</span>
          </span>
          <ChevronsUpDownIcon className="text-muted-foreground" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuItem onSelect={() => run(() => signOut())}>
          <LogOutIcon aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
