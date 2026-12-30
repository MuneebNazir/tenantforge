import type { ComponentProps, ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface FieldProps extends ComponentProps<'input'> {
  /** Also the id, so it must be unique on the page. */
  name: string;
  label: string;
  error?: string | undefined;
  hint?: ReactNode;
}

/** A labelled text field with its hint and error, which screen readers read along with it. */
export function Field({ label, error, hint, id, ...input }: FieldProps) {
  const fieldId = id ?? input.name;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={fieldId}>{label}</Label>
      <Input
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, { error, hint })}
        {...input}
      />
      <FieldNotes id={fieldId} error={error} hint={hint} />
    </div>
  );
}

export function describedBy(
  id: string,
  { error, hint }: { error?: string | undefined; hint?: ReactNode },
): string | undefined {
  return [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined;
}

export function FieldNotes({ id, error, hint }: { id: string } & Pick<FieldProps, 'error' | 'hint'>) {
  return (
    <>
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
