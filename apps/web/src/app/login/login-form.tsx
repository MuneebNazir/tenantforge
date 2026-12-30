'use client';

import { loginSchema, type UserResponse } from '@tenantforge/shared';
import { useRef } from 'react';
import { Field } from '@/components/form/field';
import { FormFailure } from '@/components/form/form-failure';
import { useForm } from '@/components/form/use-form';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { DEMO_ACCOUNT } from '@/lib/constants';
import { leavePage } from '@/lib/leave-page';
import { announceSessionChange } from '@/lib/session';

export function LoginForm({ next }: { next: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const { errors, failure, disabled, submitting, formProps } = useForm({
    schema: loginSchema,
    onValid: async (body) => {
      await api<UserResponse>('POST', '/auth/login', { body, changesSession: true });
      announceSessionChange();
      // A full page load, so nothing of an earlier session stays in the router's cache.
      await leavePage(next, { replace: true });
    },
  });

  function fillDemoAccount() {
    for (const [name, value] of Object.entries(DEMO_ACCOUNT)) {
      const field = formRef.current?.elements.namedItem(name);
      if (field instanceof HTMLInputElement) {
        field.value = value;
      }
    }
    formRef.current?.querySelector<HTMLElement>('[type=submit]')?.focus();
  }

  return (
    <form ref={formRef} className="grid gap-4" {...formProps}>
      <FormFailure message={failure} />
      <Field name="email" label="Email" type="email" autoComplete="username" error={errors.email} />
      <Field
        name="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        error={errors.password}
      />
      <div className="grid gap-2">
        <Button type="submit" size="lg" disabled={disabled}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </Button>
        <Button
          type="button"
          size="lg"
          variant="outline"
          disabled={disabled}
          onClick={fillDemoAccount}
        >
          Use demo account
        </Button>
      </div>
    </form>
  );
}
