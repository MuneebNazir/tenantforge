'use client';

import { API_KEY_SCOPES, createApiKeySchema, type IssuedApiKey } from '@tenantforge/shared';
import { useState } from 'react';
import { describedBy, Field, FieldNotes } from '@/components/form/field';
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
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { api } from '@/lib/api';
import { SCOPE_LABELS } from '@/lib/api-key-state';
import { useFocusReturn } from '@/lib/use-focus-return';
import { NewKey } from './new-key';

const DAY_MS = 24 * 60 * 60 * 1000;

function read(data: FormData) {
  const days = Number(data.get('days'));
  return {
    name: data.get('name'),
    scopes: data.getAll('scopes'),
    ...(days > 0 && { expiresAt: new Date(Date.now() + days * DAY_MS).toISOString() }),
  };
}

export function CreateKeyDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [issued, setIssued] = useState<IssuedApiKey | null>(null);
  const focusReturn = useFocusReturn();
  const { errors, failure, disabled, submitting, formProps } = useForm({
    schema: createApiKeySchema,
    read,
    onValid: async (body) => {
      setIssued(await api<IssuedApiKey>('POST', '/api-keys', { body }));
      onCreated();
    },
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        {...focusReturn}
        // A click beside the dialog must not lose the key.
        onInteractOutside={(event) => issued && event.preventDefault()}
      >
        {issued ? (
          <NewKey issued={issued} onClose={onClose} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Create API key</DialogTitle>
              <DialogDescription>It belongs to the workspace and keeps working if you leave.</DialogDescription>
            </DialogHeader>
            <form className="grid gap-4" {...formProps}>
              <FormFailure message={failure} />
              <Field
                name="name"
                id="key-name"
                label="Name"
                autoComplete="off"
                hint="What will use it, such as “Nightly import”."
                error={errors.name}
              />
              <fieldset
                className="grid gap-2"
                aria-describedby={describedBy('key-scopes', { error: errors.scopes })}
              >
                <legend className="mb-2 text-sm font-medium">What it may do</legend>
                {API_KEY_SCOPES.map((scope) => (
                  <label key={scope} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="scopes"
                      value={scope}
                      defaultChecked={scope === 'projects:read'}
                      className="size-4 rounded accent-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    />
                    {SCOPE_LABELS[scope]}
                  </label>
                ))}
                <FieldNotes id="key-scopes" error={errors.scopes} />
              </fieldset>
              <div className="grid gap-1.5">
                <Label htmlFor="key-days">Expires</Label>
                <NativeSelect id="key-days" name="days" className="w-full">
                  <NativeSelectOption value="0">Never</NativeSelectOption>
                  <NativeSelectOption value="30">In 30 days</NativeSelectOption>
                  <NativeSelectOption value="90">In 90 days</NativeSelectOption>
                  <NativeSelectOption value="365">In a year</NativeSelectOption>
                </NativeSelect>
              </div>
              <Button type="submit" size="lg" disabled={disabled}>
                {submitting ? 'Creating…' : 'Create key'}
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
