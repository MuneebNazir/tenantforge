'use client';

import type { UsageResponse } from '@tenantforge/shared';
import { type KeyboardEvent, useState } from 'react';
import { useHydrated } from '@/components/form/use-form';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { axisTicks } from '@/lib/chart-scale';

type Bucket = UsageResponse['buckets'][number];

const totalOf = ({ allowed, blocked }: Bucket) => allowed + blocked;
const percent = (value: number, of: number) => `${(value / of) * 100}%`;

/** Stacked bars, one per minute. The numbers are also in a tooltip, by mouse or arrow keys, and a table. */
export function RequestsChart({ usage: { buckets, totals } }: { usage: UsageResponse }) {
  const [active, setActive] = useState<number | null>(null);
  const time = useTimeFormat();
  const ticks = axisTicks(Math.max(...buckets.map(totalOf)));
  const top = ticks.at(-1)!;
  const activeBucket = active === null ? undefined : buckets[active];

  function onKeyDown(event: KeyboardEvent) {
    const last = buckets.length - 1;
    const from = active ?? last;
    const target = {
      ArrowLeft: Math.max(from - 1, 0),
      ArrowRight: Math.min(from + 1, last),
      Home: 0,
      End: last,
      Escape: null,
    }[event.key];
    if (target !== undefined) {
      event.preventDefault();
      setActive(target);
    }
  }

  return (
    <div className="grid gap-4 rounded-xl border p-4">
      <ul className="flex gap-4 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-xs bg-chart-1" aria-hidden />
          Allowed
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-xs bg-chart-2" aria-hidden />
          Blocked
        </li>
      </ul>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs text-muted-foreground tabular-nums">
        <div className="relative h-52 text-right" aria-hidden>
          {/* Gives the column the width of its widest label. */}
          <span className="invisible">{top}</span>
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 translate-y-1/2 leading-none"
              style={{ bottom: percent(tick, top) }}
            >
              {tick}
            </span>
          ))}
        </div>
        <div
          role="group"
          aria-roledescription="bar chart"
          aria-label={`Requests per minute in the last hour: ${totals.allowed} allowed, ${totals.blocked} blocked. Use the arrow keys to read each minute.`}
          tabIndex={0}
          className="relative h-52 rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          onKeyDown={onKeyDown}
          onFocus={(event) => {
            if (event.target.matches(':focus-visible')) {
              setActive(buckets.length - 1);
            }
          }}
          onBlur={() => setActive(null)}
          onPointerLeave={() => setActive(null)}
        >
          {ticks.map((tick) => (
            <div
              key={tick}
              className={`absolute inset-x-0 border-t ${tick === 0 ? 'border-foreground/30' : ''}`}
              style={{ bottom: percent(tick, top) }}
            />
          ))}
          <div className="absolute inset-0 flex">
            {buckets.map((bucket, i) => (
              // The whole column reacts to the pointer, not just the bar.
              <div
                key={bucket.start}
                className={`flex min-w-0 flex-1 flex-col items-center justify-end px-px ${i === active ? 'bg-foreground/6' : ''}`}
                onPointerEnter={() => setActive(i)}
                onPointerDown={() => setActive(i)}
              >
                <Segment color="bg-chart-2" value={bucket.blocked} top={top} isTop />
                {bucket.blocked > 0 && bucket.allowed > 0 && <div className="h-0.5 shrink-0" />}
                <Segment
                  color="bg-chart-1"
                  value={bucket.allowed}
                  top={top}
                  isTop={bucket.blocked === 0}
                />
              </div>
            ))}
          </div>
          <div aria-live="polite">
            {active !== null && activeBucket && (
              <div
                className="pointer-events-none absolute top-2 z-10 grid w-32 gap-1 rounded-lg border bg-popover px-2.5 py-2 text-popover-foreground shadow-md"
                // Beside the column, on the side with more room.
                style={
                  active < buckets.length / 2
                    ? { left: `calc(${percent(active + 1, buckets.length)} + 6px)` }
                    : { right: `calc(${percent(buckets.length - active, buckets.length)} + 6px)` }
                }
              >
                <span className="text-muted-foreground">{time(activeBucket.start)}</span>
                <TooltipRow color="bg-chart-2" value={activeBucket.blocked} label="blocked" />
                <TooltipRow color="bg-chart-1" value={activeBucket.allowed} label="allowed" />
              </div>
            )}
          </div>
        </div>
        <div className="relative col-start-2 mt-2 h-4" aria-hidden>
          {buckets.map(({ start }, i) => {
            const minute = new Date(start).getUTCMinutes();
            return (
              minute % 10 === 0 && (
                <span
                  key={start}
                  className={`absolute -translate-x-1/2 ${minute % 20 === 0 ? '' : 'hidden sm:block'}`}
                  style={{ left: percent(i + 0.5, buckets.length) }}
                >
                  {time(start)}
                </span>
              )
            );
          })}
        </div>
      </div>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          Show as a table
        </summary>
        <div className="mt-2 max-h-72 overflow-y-auto rounded-lg border" tabIndex={0} role="region" aria-label="Requests per minute">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Minute</TableHead>
                <TableHead className="text-right">Allowed</TableHead>
                <TableHead className="pr-4 text-right">Blocked</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="tabular-nums">
              {buckets.toReversed().map(({ start, allowed, blocked }) => (
                <TableRow key={start}>
                  <TableCell className="pl-4">{time(start)}</TableCell>
                  <TableCell className="text-right">{allowed}</TableCell>
                  <TableCell className="pr-4 text-right">{blocked}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </details>
    </div>
  );
}

interface SegmentProps {
  color: string;
  value: number;
  top: number;
  /** Only the end of the bar is rounded. */
  isTop: boolean;
}

function Segment({ color, value, top, isTop }: SegmentProps) {
  return (
    value > 0 && (
      <div
        className={`min-h-0.5 w-full max-w-6 ${color} ${isTop ? 'rounded-t-[4px]' : ''}`}
        style={{ height: percent(value, top) }}
      />
    )
  );
}

function TooltipRow({ color, value, label }: { color: string; value: number; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-0.5 w-2.5 rounded-full ${color}`} aria-hidden />
      <strong className="text-sm font-semibold">{value}</strong>
      <span className="text-muted-foreground">{label}</span>
    </span>
  );
}

/** Hours and minutes in the reader's time zone; in UTC until the page has started. */
function useTimeFormat(): (value: string) => string {
  const hydrated = useHydrated();
  const format = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    ...(!hydrated && { timeZone: 'UTC' }),
  });
  return (value) => format.format(new Date(value));
}
