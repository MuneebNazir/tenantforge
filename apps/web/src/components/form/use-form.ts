'use client';

import { type SubmitEvent, useState, useSyncExternalStore } from 'react';
import type { z } from 'zod';
import { SessionEndedError } from '@/lib/api';
import { messageOf } from '@/lib/api-error';
import { fieldErrors } from '@/lib/form-errors';

interface FormOptions<T> {
  /** From packages/shared, so the form and the API agree. */
  schema: z.ZodType<T>;
  /** The default takes every field as text, under its name. */
  read?: (data: FormData) => unknown;
  onValid: (value: T, form: HTMLFormElement) => Promise<void>;
}

/** Checks a form with a zod schema, then runs `onValid` and shows what goes wrong there. */
export function useForm<T>({ schema, read = Object.fromEntries, onValid }: FormOptions<T>) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const hydrated = useHydrated();

  async function submit(form: HTMLFormElement) {
    setFailure(null);
    const result = schema.safeParse(read(new FormData(form)));
    if (!result.success) {
      const found = fieldErrors(result.error.issues);
      setErrors(found);
      form.querySelector<HTMLElement>(`[name="${Object.keys(found)[0]}"]`)?.focus();
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await onValid(result.data, form);
    } catch (error) {
      if (!(error instanceof SessionEndedError)) {
        setFailure(messageOf(error));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return {
    errors,
    failure,
    /** Also true until the page has started: sent too early, a form would bypass all of this. */
    disabled: submitting || !hydrated,
    submitting,
    formProps: {
      // Never used, but the default would put the fields in the address.
      method: 'post',
      noValidate: true,
      onSubmit: (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        void submit(event.currentTarget);
      },
    },
  } as const;
}

const subscribe = () => () => undefined;

export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
