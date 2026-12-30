'use client';

import { createWorkspaceSchema, type WorkspaceMembership } from '@tenantforge/shared';
import type { RefObject } from 'react';
import { api } from '@/lib/api';
import { useFocusReturn } from '@/lib/use-focus-return';
import { openWorkspace } from '@/lib/workspace-actions';
import { Field } from './form/field';
import { FormFailure } from './form/form-failure';
import { useForm } from './form/use-form';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';

/** The API makes the workspace's address from its name. */
export function CreateWorkspaceForm({ className }: { className?: string }) {
  const { errors, failure, disabled, submitting, formProps } = useForm({
    schema: createWorkspaceSchema,
    onValid: async (body) => {
      const { tenant } = await api<WorkspaceMembership>('POST', '/workspaces', { body });
      await openWorkspace(tenant.id, `${tenant.name} was created.`);
    },
  });
  return (
    <form className={className ?? 'grid gap-4'} {...formProps}>
      <FormFailure message={failure} />
      <Field
        name="name"
        id="workspace-name"
        label="Workspace name"
        autoComplete="organization"
        error={errors.name}
      />
      <Button type="submit" size="lg" disabled={disabled}>
        {submitting ? 'Creating…' : 'Create workspace'}
      </Button>
    </form>
  );
}

interface CreateWorkspaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Gets the focus when the dialog closes: the menu item that opened it is gone by then. */
  returnFocusTo: RefObject<HTMLElement | null>;
}

export function CreateWorkspaceDialog({ returnFocusTo, ...props }: CreateWorkspaceDialogProps) {
  const focusReturn = useFocusReturn(() => returnFocusTo.current);
  return (
    <Dialog {...props}>
      <DialogContent {...focusReturn}>
        <DialogHeader>
          <DialogTitle>Create workspace</DialogTitle>
          <DialogDescription>
            It starts on the Free plan, with you as its owner. You go there right away.
          </DialogDescription>
        </DialogHeader>
        <CreateWorkspaceForm />
      </DialogContent>
    </Dialog>
  );
}
