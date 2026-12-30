'use client';

import { hasPermission, type Project, type Role } from '@tenantforge/shared';
import { FolderKanbanIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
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
import { useMutation } from '@/lib/use-mutation';
import { ProjectDialog } from './project-dialog';

type OpenDialog = { kind: 'create' } | { kind: 'rename' | 'delete'; project: Project };

export function Projects({ projects, role }: { projects: Project[]; role: Role }) {
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const { mutate, refresh, pending } = useMutation();
  const close = () => setDialog(null);

  return (
    <>
      <PageHeader
        title="Projects"
        description="What your workspace is working on. API keys can manage these too."
        action={
          hasPermission(role, 'projects:create') && (
            <Button size="lg" onClick={() => setDialog({ kind: 'create' })}>
              <PlusIcon aria-hidden />
              New project
            </Button>
          )
        }
      />
      {projects.length === 0 ? (
        <EmptyState icon={FolderKanbanIcon} title="No projects yet">
          Create the first one here, or with an API key through the API.
        </EmptyState>
      ) : (
        <div className="rounded-xl border" aria-busy={pending}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Name</TableHead>
                <TableHead className="hidden sm:table-cell">Created</TableHead>
                <TableHead className="hidden sm:table-cell">Last change</TableHead>
                <TableHead className="pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map((project) => (
                <TableRow key={project.id}>
                  <TableCell className="pl-4 font-medium whitespace-normal wrap-anywhere">
                    {project.name}
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground sm:table-cell">
                    <LocalTime value={project.createdAt} />
                    {project.createdByApiKeyId && ' by an API key'}
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground sm:table-cell">
                    <LocalTime value={project.updatedAt} />
                  </TableCell>
                  <TableCell className="pr-4 text-right whitespace-nowrap">
                    {hasPermission(role, 'projects:update') && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Rename ${project.name}`}
                        onClick={() => setDialog({ kind: 'rename', project })}
                      >
                        <PencilIcon aria-hidden />
                      </Button>
                    )}
                    {hasPermission(role, 'projects:delete') && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${project.name}`}
                        onClick={() => setDialog({ kind: 'delete', project })}
                      >
                        <Trash2Icon aria-hidden />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {(dialog?.kind === 'create' || dialog?.kind === 'rename') && (
        <ProjectDialog
          project={dialog.kind === 'rename' ? dialog.project : undefined}
          onClose={close}
          onSaved={refresh}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete ${dialog.project.name}?`}
          description="This cannot be undone."
          confirmLabel="Delete project"
          destructive
          pending={pending}
          removesTrigger
          onConfirm={() =>
            mutate(
              () => api('DELETE', `/projects/${dialog.project.id}`),
              `${dialog.project.name} was deleted.`,
            )
          }
          onClose={close}
        />
      )}
    </>
  );
}
