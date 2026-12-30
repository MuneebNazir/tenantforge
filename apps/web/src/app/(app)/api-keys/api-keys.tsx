'use client';

import { type ApiKey, hasPermission, type Role } from '@tenantforge/shared';
import { KeyRoundIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { LocalTime } from '@/components/local-time';
import { PageHeader } from '@/components/page-header';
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
import { replacedKeyIds } from '@/lib/api-key-state';
import { useMutation } from '@/lib/use-mutation';
import { CreateKeyDialog } from './create-key-dialog';
import { RotateKeyDialog } from './rotate-key-dialog';

type OpenDialog = { kind: 'create' } | { kind: 'rotate' | 'revoke'; apiKey: ApiKey };

export function ApiKeys({ apiKeys, role }: { apiKeys: ApiKey[]; role: Role }) {
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const { mutate, refresh, pending } = useMutation();
  const replaced = replacedKeyIds(apiKeys);
  const close = () => setDialog(null);

  return (
    <>
      <PageHeader
        title="API keys"
        description="Programs use these to call the API for this workspace. All keys share its rate limit."
        action={
          hasPermission(role, 'api_keys:create') && (
            <Button size="lg" onClick={() => setDialog({ kind: 'create' })}>
              <PlusIcon aria-hidden />
              Create API key
            </Button>
          )
        }
      />
      {apiKeys.length === 0 ? (
        <EmptyState icon={KeyRoundIcon} title="No API keys yet">
          Create one to call the API or to try the rate limit.
        </EmptyState>
      ) : (
        <div className="rounded-xl border" aria-busy={pending}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Name</TableHead>
                <TableHead className="hidden md:table-cell">Scopes</TableHead>
                <TableHead className="hidden md:table-cell">Last used</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {apiKeys.map((apiKey) => (
                <TableRow key={apiKey.id}>
                  <TableCell className="pl-4 whitespace-normal wrap-anywhere">
                    <span className="font-medium">{apiKey.name}</span>
                    <code className="block text-xs text-muted-foreground">{apiKey.prefix}…</code>
                    <span className="block text-xs text-muted-foreground md:hidden">
                      <Scopes apiKey={apiKey} />
                      <span className="block">
                        Last used: <LastUsed apiKey={apiKey} />
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="hidden text-xs md:table-cell">
                    <Scopes apiKey={apiKey} />
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">
                    <LastUsed apiKey={apiKey} />
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <Status apiKey={apiKey} replaced={replaced.has(apiKey.id)} />
                  </TableCell>
                  <TableCell className="pr-4">
                    {apiKey.status === 'active' && (
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {hasPermission(role, 'api_keys:rotate') && !replaced.has(apiKey.id) && (
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={`Rotate ${apiKey.name}`}
                            onClick={() => setDialog({ kind: 'rotate', apiKey })}
                          >
                            Rotate
                          </Button>
                        )}
                        {hasPermission(role, 'api_keys:revoke') && (
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={`Revoke ${apiKey.name}`}
                            onClick={() => setDialog({ kind: 'revoke', apiKey })}
                          >
                            Revoke
                          </Button>
                        )}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {dialog?.kind === 'create' && <CreateKeyDialog onClose={close} onCreated={refresh} />}
      {dialog?.kind === 'rotate' && (
        <RotateKeyDialog apiKey={dialog.apiKey} onClose={close} onDone={refresh} />
      )}
      {dialog?.kind === 'revoke' && (
        <ConfirmDialog
          title={`Revoke ${dialog.apiKey.name}?`}
          description={`Programs that use ${dialog.apiKey.prefix}… stop working at once. This cannot be undone.`}
          confirmLabel="Revoke key"
          destructive
          removesTrigger
          pending={pending}
          onConfirm={() =>
            mutate(
              () => api('DELETE', `/api-keys/${dialog.apiKey.id}`),
              `${dialog.apiKey.name} was revoked.`,
            )
          }
          onClose={close}
        />
      )}
    </>
  );
}

const Scopes = ({ apiKey }: { apiKey: ApiKey }) => (
  <>
    {apiKey.scopes.map((scope) => (
      <code key={scope} className="block whitespace-nowrap">
        {scope}
      </code>
    ))}
  </>
);

const LastUsed = ({ apiKey }: { apiKey: ApiKey }) =>
  apiKey.lastUsedAt ? <LocalTime value={apiKey.lastUsedAt} /> : 'Never';

function Status({ apiKey, replaced }: { apiKey: ApiKey; replaced: boolean }) {
  const { status, expiresAt } = apiKey;
  if (status !== 'active') {
    return <Badge variant="secondary">{status === 'revoked' ? 'Revoked' : 'Expired'}</Badge>;
  }
  return (
    <div className="grid justify-items-start gap-1">
      <Badge variant="outline">{replaced ? 'Being replaced' : 'Active'}</Badge>
      {expiresAt && (
        <span className="text-xs text-muted-foreground">
          until <LocalTime value={expiresAt} />
        </span>
      )}
    </div>
  );
}
