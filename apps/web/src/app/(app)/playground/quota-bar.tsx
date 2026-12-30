import type { RunState } from '@/lib/load-run';

/** The unfilled part is a lighter step of the same colour, so the state shows along the whole bar. */
const LEVELS = {
  plenty: { fill: 'bg-[#257de0]', track: 'bg-[#cce3fd]' },
  low: { fill: 'bg-[#fbb315]', track: 'bg-[#feecc4]' },
  empty: { fill: 'bg-[#dc3c3d]', track: 'bg-[#f7d0d0]' },
};

/** How much of the rate limit was left at the latest answer. */
export function QuotaBar({ quota }: { quota: RunState['quota'] }) {
  const { limit, remaining } = quota ?? { limit: 0, remaining: 0 };
  const share = limit > 0 ? remaining / limit : 0;
  const { fill, track } = LEVELS[remaining === 0 ? 'empty' : share <= 0.25 ? 'low' : 'plenty'];
  return (
    <div className="grid gap-2">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span id="quota-label" className="font-medium">
          Quota left
        </span>
        <span className="text-muted-foreground">
          {quota ? (
            <>
              <strong className="font-semibold text-foreground">{remaining}</strong> of {limit}
              {remaining === 0 && ', used up'}
            </>
          ) : (
            'Not known yet'
          )}
        </span>
      </div>
      {quota && (
        <div
          role="meter"
          aria-labelledby="quota-label"
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={remaining}
          aria-valuetext={`${remaining} of ${limit}`}
          className={`h-2.5 overflow-hidden rounded-full ${track}`}
        >
          <div
            className={`h-full rounded-full motion-safe:transition-[width] ${fill}`}
            style={{ width: `${share * 100}%` }}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        X-RateLimit-Remaining out of X-RateLimit-Limit, from the latest answer.
      </p>
    </div>
  );
}
