'use client';

import type { ComponentProps } from 'react';
import { signOut } from '@/lib/workspace-actions';
import { useAction } from '@/lib/use-action';
import { Button } from './ui/button';

type SignOutButtonProps = ComponentProps<typeof Button> & { next?: string };

export function SignOutButton({ next, children = 'Sign out', ...props }: SignOutButtonProps) {
  const { run, pending } = useAction();
  return (
    <Button {...props} disabled={pending} onClick={() => run(() => signOut(next))}>
      {children}
    </Button>
  );
}
