'use client';

import type { User, WorkspaceMembership } from '@tenantforge/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FormFailure } from '@/components/form/form-failure';
import { SignOutButton } from '@/components/sign-out-button';
import { TextLink } from '@/components/text-link';
import { Button } from '@/components/ui/button';
import { useHydrated } from '@/components/form/use-form';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api-error';
import { useAction } from '@/lib/use-action';
import { openWorkspace } from '@/lib/workspace-actions';

interface AcceptInvitationProps {
  token: string;
  /** The address of this page, to stay on it after signing out. */
  here: string;
  user: User;
  /** Masked. */
  invitedEmail: string;
}

type Problem = 'wrong-account' | 'already-member';

const PROBLEMS: Record<string, Problem> = {
  INVITATION_EMAIL_MISMATCH: 'wrong-account',
  ALREADY_MEMBER: 'already-member',
};

export function AcceptInvitation({ token, here, user, invitedEmail }: AcceptInvitationProps) {
  const router = useRouter();
  const [problem, setProblem] = useState<Problem | null>(null);
  /** Set once accepted. If opening the workspace then fails, only that is tried again. */
  const [joined, setJoined] = useState<WorkspaceMembership['tenant'] | null>(null);
  const { run, pending } = useAction();
  const hydrated = useHydrated();

  async function accept() {
    let tenant = joined;
    if (!tenant) {
      try {
        const body = { token };
        ({ tenant } = await api<WorkspaceMembership>('POST', '/invitations/accept', { body }));
        setJoined(tenant);
      } catch (error) {
        const known = error instanceof ApiError && PROBLEMS[error.code];
        if (known) {
          setProblem(known);
          return;
        }
        // It may have been used or withdrawn since the page was loaded, which the page explains.
        router.refresh();
        throw error;
      }
    }
    await openWorkspace(tenant.id, `Welcome to ${tenant.name}.`);
  }

  if (problem === 'already-member') {
    return (
      <div className="grid gap-3">
        <FormFailure message="You are already a member of this workspace." />
        <TextLink href="/workspaces">Choose a workspace</TextLink>
      </div>
    );
  }
  if (problem === 'wrong-account') {
    return (
      <div className="grid gap-3">
        <FormFailure
          message={`You are signed in as ${user.email}, but this invitation was sent to ${invitedEmail}.`}
        />
        <SignOutButton size="lg" next={here}>
          Sign out and use another account
        </SignOutButton>
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <Button size="lg" disabled={pending || !hydrated} onClick={() => run(accept)}>
        {pending ? 'Joining…' : joined ? `Open ${joined.name}` : 'Accept invitation'}
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        Signed in as {user.email}.{' '}
        <SignOutButton variant="link" className="h-auto p-0 text-xs" next={here}>
          Not you?
        </SignOutButton>
      </p>
    </div>
  );
}
