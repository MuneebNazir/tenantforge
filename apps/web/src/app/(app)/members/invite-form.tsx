'use client';

import { createInvitationSchema, type IssuedInvitation, type Role } from '@tenantforge/shared';
import { toast } from 'sonner';
import { Field } from '@/components/form/field';
import { FormFailure } from '@/components/form/form-failure';
import { useForm } from '@/components/form/use-form';
import { RoleSelect } from '@/components/role-select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { grantableRoles } from '@/lib/member-rules';

interface InviteFormProps {
  role: Role;
  /** After every attempt. Also a failed one can have saved the invitation, if only the email failed. */
  onChange: () => void;
  onSent: (invitation: IssuedInvitation) => void;
}

export function InviteForm({ role, onChange, onSent }: InviteFormProps) {
  const { errors, failure, disabled, submitting, formProps } = useForm({
    schema: createInvitationSchema,
    onValid: async (body, form) => {
      try {
        const invitation = await api<IssuedInvitation>('POST', '/invitations', { body });
        onSent(invitation);
        toast.success(`${invitation.email} was invited.`);
        form.reset();
      } finally {
        onChange();
      }
    },
  });
  return (
    <section className="grid gap-4 rounded-xl border p-4" aria-labelledby="invite-title">
      <h2 id="invite-title" className="font-semibold">
        Invite someone
      </h2>
      <form className="grid gap-4" {...formProps}>
        <FormFailure message={failure} />
        <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto]">
          <Field name="email" label="Email" type="email" autoComplete="off" error={errors.email} />
          <div className="grid gap-1.5">
            <Label htmlFor="invite-role">Role</Label>
            <RoleSelect
              id="invite-role"
              name="role"
              className="w-full"
              defaultValue="MEMBER"
              roles={grantableRoles(role)}
            />
          </div>
          <Button type="submit" disabled={disabled} className="sm:mt-5">
            {submitting ? 'Sending…' : 'Send invitation'}
          </Button>
        </div>
      </form>
    </section>
  );
}
