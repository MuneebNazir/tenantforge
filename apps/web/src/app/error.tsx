'use client';

import { type ErrorPageProps, ErrorState } from '@/components/error-state';

export default function RootError(props: ErrorPageProps) {
  return (
    <main className="grid min-h-svh place-items-center">
      <ErrorState {...props} />
    </main>
  );
}
