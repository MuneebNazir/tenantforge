'use client';

import { useEffect, useState } from 'react';
import { CenteredPage } from '@/components/centered-page';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { leavePage } from '@/lib/leave-page';
import { withNext } from '@/lib/safe-path';
import { ensureSession, isSignedIn } from '@/lib/session';

/**
 * Refreshes the session and goes on to `next`. If the session is over, the API has removed its
 * cookies, so a protected page leads to the login page from there.
 */
export function RefreshSession({ next }: { next: string }) {
  const [attempt, setAttempt] = useState(1);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let left = false;
    void (async () => {
      try {
        const state = await ensureSession();
        if (state === 'active' && !(await isSignedIn())) {
          // The new token is refused as well. Without this, `next` would lead straight back here.
          await api('POST', '/auth/logout', { changesSession: true });
        }
        if (!left) {
          // Not through the router, which may have cached the way here.
          void leavePage(next, { replace: true });
        }
      } catch {
        if (!left) {
          setFailed(true);
        }
      }
    })();
    return () => {
      left = true;
    };
  }, [next, attempt]);

  if (!failed) {
    return (
      <main className="grid min-h-svh place-items-center text-sm text-muted-foreground">
        <p role="status">One moment…</p>
        <noscript>TenantForge needs JavaScript to keep you signed in.</noscript>
      </main>
    );
  }
  return (
    <CenteredPage title="Your session could not be checked" description="The server did not answer.">
      <Button
        size="lg"
        onClick={() => {
          setFailed(false);
          setAttempt(attempt + 1);
        }}
      >
        Try again
      </Button>
      <Button size="lg" variant="outline" asChild>
        <a href={withNext('/login', next)}>Sign in instead</a>
      </Button>
    </CenteredPage>
  );
}
