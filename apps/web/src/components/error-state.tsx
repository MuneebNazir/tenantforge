'use client';

import { useRouter } from 'next/navigation';
import { startTransition } from 'react';
import { describeStatus } from '@/lib/api-error';
import { Button } from './ui/button';

export interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/** For Next.js error pages. The digest has the status of a failed API request; see ApiError. */
export function ErrorState({ error, reset }: ErrorPageProps) {
  const router = useRouter();
  const status = /^api:(\d+)$/.exec(error.digest ?? '')?.[1];
  return (
    <div role="alert" className="grid justify-items-center gap-4 px-4 py-16 text-center text-sm">
      <div className="grid gap-1">
        <h1 className="text-base font-semibold">This page could not be loaded</h1>
        <p className="text-muted-foreground">
          {status ? describeStatus(Number(status)) : 'Something went wrong. Try again.'}
        </p>
      </div>
      <Button
        variant="outline"
        onClick={() =>
          // Fetches the data again, then shows the page instead of this message.
          startTransition(() => {
            router.refresh();
            reset();
          })
        }
      >
        Try again
      </Button>
    </div>
  );
}
