'use client';

import type { Member, Role } from '@tenantforge/shared';
import { UserMinusIcon } from 'lucide-react';
import { useState } from 'react';
import { RoleBadge } from '@/components/badges';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { LocalTime } from '@/components/local-time';
import { RoleSelect } from '@/components/role-select';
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
import { grantableRoles, mayChangeRole, mayRemove } from '@/lib/member-rules';
import { useMutation } from '@/lib/use-mutation';

type Change = { kind: 'role'; member: Member; to: Role } | { kind: 'remove'; member: Member };

interface MembersTableProps {
  members: Member[];
  userId: string;
  role: Role;
}

export function MembersTable({ members, userId, role }: MembersTableProps) {
  const [change, setChange] = useState<Change | null>(null);
  const { mutate, pending } = useMutation();
  const close = () => setChange(null);

  return (
    <div className="rounded-xl border" aria-busy={pending}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Name</TableHead>
            <TableHead>Role</TableHead>
            <TableHead className="hidden sm:table-cell">Joined</TableHead>
            <TableHead className="pr-4">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((member) => {
            const target = { role: member.role, isSelf: member.userId === userId };
            return (
              <TableRow key={member.userId}>
                <TableCell className="pl-4 whitespace-normal wrap-anywhere">
                  <span className="font-medium">{member.name}</span>
                  {target.isSelf && <span className="text-muted-foreground"> (you)</span>}
                  <span className="block text-muted-foreground">{member.email}</span>
                </TableCell>
                <TableCell>
                  {mayChangeRole(role, target) ? (
                    <RoleSelect
                      aria-label={`Role of ${member.name}`}
                      roles={grantableRoles(role)}
                      // Controlled: it shows the new role only after it has been confirmed and saved.
                      value={member.role}
                      onChange={(event) =>
                        setChange({ kind: 'role', member, to: event.target.value as Role })
                      }
                    />
                  ) : (
                    <RoleBadge role={member.role} />
                  )}
                </TableCell>
                <TableCell className="hidden text-muted-foreground sm:table-cell">
                  <LocalTime value={member.joinedAt} dateOnly />
                </TableCell>
                <TableCell className="pr-4 text-right">
                  {mayRemove(role, target) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${member.name}`}
                      onClick={() => setChange({ kind: 'remove', member })}
                    >
                      <UserMinusIcon aria-hidden />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {change?.kind === 'role' && (
        <ConfirmDialog
          title={`Change the role of ${change.member.name}?`}
          description={`From ${ROLE_LABELS[change.member.role]} to ${ROLE_LABELS[change.to]}. It takes effect with their next click.`}
          confirmLabel="Change role"
          pending={pending}
          onConfirm={() =>
            mutate(
              () =>
                api('PATCH', `/members/${change.member.userId}`, { body: { role: change.to } }),
              `${change.member.name} is now ${ROLE_LABELS[change.to].toLowerCase()}.`,
            )
          }
          onClose={close}
        />
      )}
      {change?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remove ${change.member.name}?`}
          description="They lose access to this workspace at once. Projects and API keys they created stay."
          confirmLabel="Remove member"
          destructive
          removesTrigger
          pending={pending}
          onConfirm={() =>
            mutate(
              () => api('DELETE', `/members/${change.member.userId}`),
              `${change.member.name} was removed.`,
            )
          }
          onClose={close}
        />
      )}
    </div>
  );
}
