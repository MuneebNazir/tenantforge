'use client';

import { type ApiKey, type IssuedApiKey, rotateApiKeySchema } from '@tenantforge/shared';
import { useState } from 'react';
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
import { useFocusReturn } from '@/lib/use-focus-return';
import { NewKey } from './new-key';

const HOUR = 60 * 60;

interface RotateKeyDialogProps {
  apiKey: ApiKey;
  onClose: () => void;
  /** After every attempt: a refusal means that the list is out of date. */
  onDone: () => void;
}

export function RotateKeyDialog({ apiKey, onClose, onDone }: RotateKeyDialogProps) {
  const [issued, setIssued] = useState<IssuedApiKey | null>(null);
  const focusReturn = useFocusReturn((opener) => (issued ? null : opener));
  const { failure, disabled, submitting, formProps } = useForm({
    schema: rotateApiKeySchema,
    read: (data) => ({ gracePeriodSeconds: Number(data.get('grace')) }),
    onValid: async (body) => {
      try {
        setIssued(await api<IssuedApiKey>('POST', `/api-keys/${apiKey.id}/rotate`, { body }));
      } finally {
        onDone();
      }
    },
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        {...focusReturn}
        onInteractOutside={(event) => issued && event.preventDefault()}
      >
        {issued ? (
          <NewKey issued={issued} onClose={onClose} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="wrap-anywhere">Rotate {apiKey.name}</DialogTitle>
              <DialogDescription>
                Makes a new key with the same name, scopes and expiry.
              </DialogDescription>
            </DialogHeader>
            <form className="grid gap-4" {...formProps}>
              <FormFailure message={failure} />
              <div className="grid gap-1.5">
                <Label htmlFor="grace">The old key, {apiKey.prefix}…, keeps working</Label>
                <NativeSelect id="grace" name="grace" className="w-full" defaultValue={24 * HOUR}>
                  <NativeSelectOption value={0}>Not at all: it stops now</NativeSelectOption>
                  <NativeSelectOption value={HOUR}>For an hour</NativeSelectOption>
                  <NativeSelectOption value={24 * HOUR}>For a day</NativeSelectOption>
                  <NativeSelectOption value={7 * 24 * HOUR}>For a week</NativeSelectOption>
                </NativeSelect>
              </div>
              <Button type="submit" size="lg" disabled={disabled}>
                {submitting ? 'Rotating…' : 'Rotate key'}
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
