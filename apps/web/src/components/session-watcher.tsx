'use client';

import { useEffect } from 'react';
import { toast } from 'sonner';
import { takeFlash } from '@/lib/flash';
import { followSessionChanges } from '@/lib/session';

/** On every page: follows the session of the other tabs, and shows a message left by the last page. */
export function SessionWatcher() {
  useEffect(() => followSessionChanges(), []);
  useEffect(() => {
    const message = takeFlash();
    if (message) {
      toast.success(message);
    }
  }, []);
  return null;
}
