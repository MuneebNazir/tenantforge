'use client';

import type { UsageResponse } from '@tenantforge/shared';
import { ChartColumnIcon, RefreshCwIcon, TriangleAlertIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useAction } from '@/lib/use-action';
import { RequestsChart } from './requests-chart';

interface Data {
  hour: UsageResponse;
  day: UsageResponse;
}

const number = new Intl.NumberFormat('en-GB');

export function Usage({ initial }: { initial: Data }) {
  const [{ hour, day }, setData] = useState(initial);
  const { run, pending } = useAction();

  const refresh = () =>
    run(async () => {
      const [hour, day] = await Promise.all([
        api<UsageResponse>('GET', '/usage?range=1h'),
        api<UsageResponse>('GET', '/usage?range=24h'),
      ]);
      setData({ hour, day });
    });

  const quiet = hour.totals.allowed + hour.totals.blocked === 0;
  return (
    <>
      <PageHeader
        title="Usage"
        description="Requests to the API with the keys of this workspace. Blocked ones were over the rate limit."
        action={
          <Button variant="outline" size="lg" aria-disabled={pending} onClick={() => !pending && refresh()}>
            <RefreshCwIcon className={pending ? 'motion-safe:animate-spin' : ''} aria-hidden />
            Refresh
          </Button>
        }
      />
      {!(hour.complete && day.complete) && (
        <p role="status" className="flex gap-2 rounded-lg border px-3 py-2 text-sm">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          The latest minutes are missing, because Redis did not answer. Try again soon.
        </p>
      )}
      <div className={pending ? 'grid gap-6 opacity-60' : 'grid gap-6'} aria-busy={pending}>
        <section aria-labelledby="day-title" className="grid gap-3">
          <h2 id="day-title" className="font-semibold">
            Last 24 hours
          </h2>
          <dl className="grid grid-cols-2 gap-3">
            <Total label="Allowed">{number.format(day.totals.allowed)}</Total>
            <Total label="Blocked">{number.format(day.totals.blocked)}</Total>
          </dl>
        </section>
        <section aria-labelledby="hour-title" className="grid gap-3">
          <h2 id="hour-title" className="font-semibold">
            Requests per minute, last hour
          </h2>
          {quiet ? (
            <EmptyState icon={ChartColumnIcon} title="No requests in the last hour">
              Requests show up here as soon as a program calls the API with one of your keys.
            </EmptyState>
          ) : (
            <RequestsChart usage={hour} />
          )}
        </section>
      </div>
    </>
  );
}

const Total = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="rounded-xl border p-4">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="text-2xl font-semibold tracking-tight">{children}</dd>
  </div>
);
