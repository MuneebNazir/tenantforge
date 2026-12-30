'use client';

import type { Invitation, IssuedInvitation, Role } from '@tenantforge/shared';
import { MailIcon } from 'lucide-react';
import { useState } from 'react';
import { RoleBadge } from '@/components/badges';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { CopyButton } from '@/components/copy-button';
import { EmptyState } from '@/components/empty-state';
import { useHydrated } from '@/components/form/use-form';
import { LocalTime } from '@/components/local-time';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api } from '@/lib/api';
import { ROLE_LABELS } from '@/lib/labels';
import { mayResend, mayRevoke } from '@/lib/member-rules';
import { useMutation } from '@/lib/use-mutation';
import { InviteForm } from './invite-form';

interface InvitationsProps {
  invitations: Invitation[];
  role: Role;
}

export function Invitations({ invitations, role }: InvitationsProps) {
  /** By invitation id. The API gives each link out once, so this only has the latest ones. */
  const [links, setLinks] = useState<Record<string, string>>({});
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  const { mutate, refresh, pending } = useMutation();
  const remember = ({ id, link }: IssuedInvitation) =>
    setLinks((known) => ({ ...known, [id]: link }));

  // The button is not disabled meanwhile, since it would lose the focus.
  async function resend({ id, email }: Invitation) {
    if (!pending) {
      await mutate(
        async () => remember(await api<IssuedInvitation>('POST', `/invitations/${id}/resend`)),
        `${email} has a new link. The old one no longer works.`,
      );
    }
  }

  return (
    <>
      <InviteForm role={role} onChange={refresh} onSent={remember} />
      <section className="grid gap-3" aria-labelledby="pending-title">
        <div className="grid gap-1">
          <h2 id="pending-title" className="font-semibold">
            Pending invitations
          </h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            You can copy a link until you leave this page. After that, resend the invitation to get a
            new link; the old one then stops working.
          </p>
        </div>
        {invitations.length === 0 ? (
          <EmptyState icon={MailIcon} title="No pending invitations" />
        ) : (
          <div className="rounded-xl border" aria-busy={pending}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Email</TableHead>
                  <TableHead className="hidden sm:table-cell">Role</TableHead>
                  <TableHead className="hidden sm:table-cell">Expires</TableHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invitations.map((invitation) => {
                  const { id, email } = invitation;
                  const link = links[id];
                  return (
                    // Resending changes the id. An email has one pending invitation at most.
                    <TableRow key={email}>
                      <TableCell className="pl-4 font-medium whitespace-normal wrap-anywhere">
                        {email}
                        <span className="block font-normal text-muted-foreground sm:hidden">
                          {ROLE_LABELS[invitation.role]}, <Expiry value={invitation.expiresAt} />
                        </span>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <RoleBadge role={invitation.role} />
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">
                        <Expiry value={invitation.expiresAt} />
                      </TableCell>
                      <TableCell className="pr-4">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {link && (
                            <CopyButton
                              text={link}
                              what="Link"
                              size="sm"
                              aria-label={`Copy link for ${email}`}
                            >
                              Copy link
                            </CopyButton>
                          )}
                          {mayResend(role, invitation.role) && (
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Resend to ${email}`}
                              onClick={() => void resend(invitation)}
                            >
                              Resend
                            </Button>
                          )}
                          {mayRevoke(role, invitation.role) && (
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Revoke invitation of ${email}`}
                              onClick={() => setRevoking(invitation)}
                            >
                              Revoke
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
      {revoking && (
        <ConfirmDialog
          title={`Revoke the invitation of ${revoking.email}?`}
          description="The link in their email stops working. You can invite them again."
          confirmLabel="Revoke invitation"
          destructive
          removesTrigger
          pending={pending}
          onConfirm={() =>
            mutate(
              () => api('DELETE', `/invitations/${revoking.id}`),
              `The invitation of ${revoking.email} was revoked.`,
            )
          }
          onClose={() => setRevoking(null)}
        />
      )}
    </>
  );
}

function Expiry({ value }: { value: string }) {
  const hydrated = useHydrated();
  // The clock is only read in the browser, so that both render the same at first.
  return hydrated && isPast(value) ? (
    <Badge variant="destructive">Expired</Badge>
  ) : (
    <>
      <span className="sm:hidden">until </span>
      <LocalTime value={value} />
    </>
  );
}

const isPast = (value: string) => Date.parse(value) <= Date.now();
