import type { InvitationPreview } from '@tenantforge/shared';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { CenteredPage } from '@/components/centered-page';
import { TextLink } from '@/components/text-link';
import { Button } from '@/components/ui/button';
import { ROLE_LABELS } from '@/lib/labels';
import { withNext } from '@/lib/safe-path';
import { getSession, tryData } from '@/lib/server/api';
import { AcceptInvitation } from './accept-invitation';

export const metadata: Metadata = { title: 'Invitation', robots: { index: false } };

/** Why a link does not work, by the API's error code. */
const DEAD_LINKS: Record<string, { title: string; description: string }> = {
  INVITATION_NOT_FOUND: {
    title: 'This invitation does not exist',
    description: 'Check that you opened the whole link from the email.',
  },
  INVITATION_USED: {
    title: 'This invitation was already used',
    description: 'If it was you, you are a member: sign in and choose the workspace.',
  },
  INVITATION_REVOKED: {
    title: 'This invitation no longer works',
    description:
      'It was withdrawn or replaced by a newer one. Look for a later email, or ask for a new invitation.',
  },
  INVITATION_EXPIRED: {
    title: 'This invitation has expired',
    description: 'Ask the person who invited you to send it again.',
  },
};

export default async function InvitePage({ params }: PageProps<'/invite/[token]'>) {
  const { token } = await params;
  const session = await getSession();
  const result = await tryData<InvitationPreview>(
    `/invitations/preview?token=${encodeURIComponent(token)}`,
  );
  if ('error' in result) {
    const dead = DEAD_LINKS[result.error.code];
    if (!dead) {
      throw result.error;
    }
    return (
      <CenteredPage {...dead}>
        <TextLink href="/">{session ? 'Go to your workspace' : 'Sign in'}</TextLink>
      </CenteredPage>
    );
  }

  const { tenantName, role, email } = result.data;
  const here = `/invite/${token}`;
  return (
    <CenteredPage title={`Join ${tenantName}`} description="You have been invited to this workspace.">
      <dl className="grid gap-2 rounded-lg bg-muted px-3 py-2.5">
        <Detail label="Workspace">{tenantName}</Detail>
        <Detail label="Your role">{ROLE_LABELS[role]}</Detail>
        <Detail label="Sent to">{email}</Detail>
      </dl>
      {session ? (
        <AcceptInvitation token={token} here={here} user={session.user} invitedEmail={email} />
      ) : (
        <div className="grid gap-2">
          <p className="text-muted-foreground">
            Continue with the email address it was sent to. You come back here afterwards.
          </p>
          <Button size="lg" asChild>
            <a href={withNext('/signup', here)}>Create an account</a>
          </Button>
          <Button size="lg" variant="outline" asChild>
            <a href={withNext('/login', here)}>I have an account</a>
          </Button>
        </div>
      )}
    </CenteredPage>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right font-medium wrap-anywhere">{children}</dd>
    </div>
  );
}
