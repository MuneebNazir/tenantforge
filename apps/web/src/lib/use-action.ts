'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { SessionEndedError } from './api';
import { messageOf } from './api-error';

/** Runs something the user clicked: one at a time, with a toast if it fails. */
export function useAction() {
  const [pending, setPending] = useState(false);

  /** Resolves to whether it worked. */
  async function perform(action: () => Promise<unknown>): Promise<boolean> {
    setPending(true);
    try {
      await action();
      return true;
    } catch (error) {
      if (!(error instanceof SessionEndedError)) {
        toast.error(messageOf(error));
      }
      return false;
    } finally {
      setPending(false);
    }
  }

  return {
    pending,
    perform,
    run: (action: () => Promise<unknown>) => void perform(action),
  };
}
