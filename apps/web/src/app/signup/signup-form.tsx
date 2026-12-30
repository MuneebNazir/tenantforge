'use client';

import { signupSchema, type UserResponse } from '@tenantforge/shared';
import { Field } from '@/components/form/field';
import { FormFailure } from '@/components/form/form-failure';
import { useForm } from '@/components/form/use-form';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { leavePage } from '@/lib/leave-page';
import { announceSessionChange } from '@/lib/session';

export function SignupForm({ next }: { next: string }) {
  const { errors, failure, disabled, submitting, formProps } = useForm({
    schema: signupSchema,
    onValid: async (body) => {
      await api<UserResponse>('POST', '/auth/signup', { body, changesSession: true });
      announceSessionChange();
      await leavePage(next, { replace: true });
    },
  });
  return (
    <form className="grid gap-4" {...formProps}>
      <FormFailure message={failure} />
      <Field name="name" label="Name" autoComplete="name" error={errors.name} />
      <Field name="email" label="Email" type="email" autoComplete="username" error={errors.email} />
      <Field
        name="password"
        label="Password"
        type="password"
        autoComplete="new-password"
        hint="At least 8 characters."
        error={errors.password}
      />
      <Button type="submit" size="lg" disabled={disabled}>
        {submitting ? 'Creating your account…' : 'Create account'}
      </Button>
    </form>
  );
}
