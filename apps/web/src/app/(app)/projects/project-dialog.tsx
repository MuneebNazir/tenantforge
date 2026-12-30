'use client';

import { type Project, projectInputSchema } from '@tenantforge/shared';
import { toast } from 'sonner';
import { Field } from '@/components/form/field';
import { FormFailure } from '@/components/form/form-failure';
import { useForm } from '@/components/form/use-form';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { useFocusReturn } from '@/lib/use-focus-return';

interface ProjectDialogProps {
  /** The project to rename. Without one, a new project is created. */
  project: Project | undefined;
  onClose: () => void;
  onSaved: () => void;
}

export function ProjectDialog({ project, onClose, onSaved }: ProjectDialogProps) {
  const { errors, failure, disabled, submitting, formProps } = useForm({
    schema: projectInputSchema,
    onValid: async (body) => {
      const saved = project
        ? await api<Project>('PATCH', `/projects/${project.id}`, { body })
        : await api<Project>('POST', '/projects', { body });
      toast.success(project ? `Renamed to ${saved.name}.` : `${saved.name} was created.`);
      onSaved();
      onClose();
    },
  });
  const focusReturn = useFocusReturn();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent {...focusReturn}>
        <DialogHeader>
          <DialogTitle>{project ? 'Rename project' : 'New project'}</DialogTitle>
          <DialogDescription>
            Everyone in this workspace can see{project ? ' the new name' : ' it'}.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" {...formProps}>
          <FormFailure message={failure} />
          <Field
            name="name"
            id="project-name"
            label="Name"
            autoComplete="off"
            defaultValue={project?.name}
            error={errors.name}
          />
          <Button type="submit" size="lg" disabled={disabled}>
            {submitting ? 'Saving…' : project ? 'Save name' : 'Create project'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
