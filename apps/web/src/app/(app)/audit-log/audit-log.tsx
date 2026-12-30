'use client';

import type { AuditLogPage, Member } from '@tenantforge/shared';
import { ScrollTextIcon } from 'lucide-react';
import { useState } from 'react';
import { EmptyState } from '@/components/empty-state';
import { LocalTime } from '@/components/local-time';
import { PageHeader } from '@/components/page-header';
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
import { describeEntry } from '@/lib/audit-text';
import { useAction } from '@/lib/use-action';

interface AuditLogProps {
  firstPage: AuditLogPage;
  members: Member[];
}

export function AuditLog({ firstPage, members }: AuditLogProps) {
  const [{ entries, nextCursor }, setLoaded] = useState(firstPage);
  const { run, pending } = useAction();
  const names = new Map(members.map(({ userId, name }) => [userId, name]));

  const loadMore = (cursor: string) =>
    run(async () => {
      const page = await api<AuditLogPage>('GET', `/audit-log?cursor=${cursor}`);
      setLoaded({ entries: [...entries, ...page.entries], nextCursor: page.nextCursor });
    });

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Changes to members, invitations, API keys and the workspace, newest first."
      />
      {entries.length === 0 ? (
        <EmptyState icon={ScrollTextIcon} title="Nothing has happened yet" />
      ) : (
        <div className="rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Who</TableHead>
                <TableHead>What</TableHead>
                <TableHead className="hidden pr-4 sm:table-cell">When</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => {
                const { action, details } = describeEntry(entry, names);
                return (
                  <TableRow key={entry.id}>
                    <TableCell className="pl-4 align-top whitespace-normal wrap-anywhere">
                      {entry.actor?.name ?? 'A deleted user'}
                      <span className="hidden text-muted-foreground sm:block">
                        {entry.actor?.email}
                      </span>
                    </TableCell>
                    <TableCell className="align-top whitespace-normal wrap-anywhere">
                      <span className="font-medium">{action}</span>
                      <span className="block text-muted-foreground">{details}</span>
                      <span className="block text-muted-foreground sm:hidden">
                        <LocalTime value={entry.createdAt} />
                      </span>
                    </TableCell>
                    <TableCell className="hidden pr-4 align-top text-muted-foreground sm:table-cell">
                      <LocalTime value={entry.createdAt} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {nextCursor && (
        <Button
          variant="outline"
          size="lg"
          className="justify-self-center"
          aria-disabled={pending}
          onClick={() => !pending && loadMore(nextCursor)}
        >
          {pending ? 'Loading…' : 'Load older entries'}
        </Button>
      )}
    </>
  );
}
