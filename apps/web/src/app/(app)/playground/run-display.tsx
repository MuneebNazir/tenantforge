'use client';

import {
  BanIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ClockIcon,
  FlaskConicalIcon,
  type LucideIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { EmptyState } from '@/components/empty-state';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { LogEntry, RunState } from '@/lib/load-run';
import { QuotaBar } from './quota-bar';

/** What a run has done so far. */
export function RunDisplay({ run }: { run: RunState | null }) {
  if (!run) {
    return (
      <EmptyState icon={FlaskConicalIcon} title="Nothing sent yet">
        Enter a key and press Start. The answers appear here as they come in.
      </EmptyState>
    );
  }
  return (
    <div className="grid min-w-0 gap-4">
      {/* Only the outcome is announced. Every answer would be too much to listen to. */}
      <p role="status" className="text-sm font-medium">
        {summary(run)}
      </p>
      <dl className="grid grid-cols-3 gap-3">
        <Counter icon={CircleCheckIcon} label="Allowed (200)" value={run.allowed} />
        <Counter icon={BanIcon} label="Blocked (429)" value={run.blocked} />
        <Counter icon={CircleAlertIcon} label="Other" value={run.failed} />
      </dl>
      <Problems run={run} />
      <div className="grid gap-4 rounded-xl border p-4">
        <QuotaBar quota={run.quota} />
        {run.blockedUntil !== null && <Countdown key={run.blockedUntil} until={run.blockedUntil} />}
      </div>
      <Log entries={run.log} />
    </div>
  );
}

function summary({ phase, sent, allowed, blocked, cancelled, queued }: RunState): string {
  switch (phase) {
    case 'running':
      return 'Sending…';
    case 'waiting':
      return `Waiting for Retry-After, then sending ${queued} more.`;
    case 'finished':
      return `Finished: ${sent} sent, ${allowed} allowed, ${blocked} blocked.`;
    case 'stopped':
      return cancelled === 0
        ? `Stopped after ${sent} requests.`
        : `Stopped after ${sent} requests. ${cancelled} of them had no answer yet and were cancelled; the API may have counted them.`;
    case 'refused':
      return 'Stopped: the API does not accept this key.';
  }
}

/** Says plainly when the numbers are not about the rate limit. */
function Problems({ run }: { run: RunState }) {
  const unanswered = run.log.filter(({ status }) => status === null).length;
  const others = [
    ...new Set(run.log.map(({ status }) => status)),
  ].filter((status) => status !== null && ![200, 401, 429].includes(status));
  return (
    <>
      {run.phase === 'refused' && (
        <Notice>
          401: the key is unknown, revoked or expired. Such requests do not count towards any limit, so
          the rest was not sent.
        </Notice>
      )}
      {unanswered > 0 && (
        <Notice>
          {unanswered} {unanswered === 1 ? 'request' : 'requests'} got no answer: the network or the
          server failed. This has nothing to do with the rate limit.
        </Notice>
      )}
      {others.length > 0 && (
        <Notice>
          Some answers had an unexpected status ({others.join(', ')}). This has nothing to do with the
          rate limit.
        </Notice>
      )}
      {run.skipped > 0 && (
        <Notice>
          {run.skipped} of the allowed requests were not counted. The API’s Redis did not answer, and
          without it the API lets requests through instead of refusing them. The numbers here do not
          show the real limit.
        </Notice>
      )}
    </>
  );
}

const Notice = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="flex gap-2 rounded-lg border border-amber-700/40 bg-amber-50 px-3 py-2 text-sm text-amber-950">
    <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
    <span>{children}</span>
  </p>
);

interface CounterProps {
  icon: LucideIcon;
  label: string;
  value: number;
}

const Counter = ({ icon: Icon, label, value }: CounterProps) => (
  <div className="rounded-xl border p-3 sm:p-4">
    <dt className="flex items-center gap-1.5 text-xs text-muted-foreground sm:text-sm">
      <Icon className="hidden size-4 shrink-0 sm:block" aria-hidden />
      {label}
    </dt>
    <dd className="text-2xl font-semibold tracking-tight">{value}</dd>
  </div>
);

/** Give it `until` as its key, so that it starts anew with every wait. */
function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  const over = now >= until;
  useEffect(() => {
    if (!over) {
      const timer = setInterval(() => setNow(Date.now()), 250);
      return () => clearInterval(timer);
    }
  }, [over]);
  return (
    <p className="flex items-center gap-2 text-sm">
      <ClockIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      {over ? (
        'Retry-After has passed: the API allows requests again.'
      ) : (
        <span role="timer">
          Blocked. A place comes free in{' '}
          <strong className="font-semibold tabular-nums">{Math.ceil((until - now) / 1000)} s</strong>.
        </span>
      )}
    </p>
  );
}

const clock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
});

const LABELS: Record<number, { icon: LucideIcon; label: string }> = {
  200: { icon: CircleCheckIcon, label: '200 Allowed' },
  401: { icon: CircleAlertIcon, label: '401 Key refused' },
  429: { icon: BanIcon, label: '429 Blocked' },
};

function Log({ entries }: { entries: readonly LogEntry[] }) {
  return (
    <section className="grid gap-2" aria-labelledby="log-title">
      <h2 id="log-title" className="text-sm font-semibold">
        Answers, newest first
      </h2>
      <div
        className="h-72 overflow-y-auto rounded-xl border"
        role="region"
        aria-labelledby="log-title"
        tabIndex={0}
      >
        <Table className="text-xs max-sm:[&_:is(td,th)]:px-1.5">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Time</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Remaining</TableHead>
              <TableHead className="pr-4 text-right">Retry-After</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="tabular-nums">
            {entries.map(({ id, time, status, remaining, retryAfterSeconds }) => {
              const { icon: Icon, label } = (status !== null && LABELS[status]) || {
                icon: CircleAlertIcon,
                label: status === null ? 'No answer' : `${status} Error`,
              };
              return (
                <TableRow key={id}>
                  <TableCell className="py-1.5 pl-4 text-muted-foreground">
                    {clock.format(time)}
                  </TableCell>
                  <TableCell className="py-1.5">
                    <span
                      className={`flex items-center gap-1.5 ${status === 200 ? '' : 'font-medium text-destructive'}`}
                    >
                      <Icon className="hidden size-3.5 shrink-0 sm:block" aria-hidden />
                      {label}
                    </span>
                  </TableCell>
                  <TableCell className="py-1.5 text-right">{remaining ?? '–'}</TableCell>
                  <TableCell className="py-1.5 pr-4 text-right">
                    {retryAfterSeconds === null ? '–' : `${retryAfterSeconds} s`}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
