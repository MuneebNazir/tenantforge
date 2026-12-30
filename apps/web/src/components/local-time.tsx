'use client';

import { useHydrated } from './form/use-form';

const DATE = { day: 'numeric', month: 'short', year: 'numeric' } as const;
const DATE_TIME = { ...DATE, hour: '2-digit', minute: '2-digit' } as const;

/** A time in the reader's time zone. The server does not know it, so UTC comes first. */
export function LocalTime({ value, dateOnly = false }: { value: string; dateOnly?: boolean }) {
  const hydrated = useHydrated();
  const format = new Intl.DateTimeFormat('en-GB', {
    ...(dateOnly ? DATE : DATE_TIME),
    ...(!hydrated && { timeZone: 'UTC' }),
  });
  return (
    <time dateTime={value} className="whitespace-nowrap">
      {format.format(new Date(value))}
    </time>
  );
}
