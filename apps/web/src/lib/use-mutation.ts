'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { toast } from 'sonner';
import { useAction } from './use-action';

/** An action that changes what the page shows: says that it worked, and loads the page's data again. */
export function useMutation() {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const { perform, pending } = useAction();
  const refresh = () => startRefresh(() => router.refresh());

  /** Resolves to whether it worked. */
  async function mutate(action: () => Promise<unknown>, success: string): Promise<boolean> {
    const worked = await perform(action);
    if (worked) {
      toast.success(success);
    }
    // After a failure too: a 403, 404 or 409 often means that the page is out of date.
    refresh();
    return worked;
  }
  return { mutate, refresh, pending: pending || refreshing };
}
