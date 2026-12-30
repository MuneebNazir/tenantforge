import { CircleAlertIcon } from 'lucide-react';

/** Why the last attempt failed. Screen readers read it out when it appears. */
export function FormFailure({ message }: { message: string | null }) {
  return (
    <div role="alert" className="empty:hidden">
      {message && (
        <p className="flex gap-2 rounded-lg bg-destructive/8 px-3 py-2 text-sm text-destructive">
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{message}</span>
        </p>
      )}
    </div>
  );
}
