import { hasPermission, type LiveUsageResponse, PLAN_LIMITS } from '@tenantforge/shared';
import type { Metadata } from 'next';
import { PlanBadge } from '@/components/badges';
import { PageHeader } from '@/components/page-header';
import { TextLink } from '@/components/text-link';
import { requireWorkspace, tryData } from '@/lib/server/api';
import { Playground } from './playground';

export const metadata: Metadata = { title: 'Playground' };

export default async function PlaygroundPage() {
  const { tenant, role } = await requireWorkspace();
  // The real limit, which a setting of the API can change. Without Redis it is not available.
  const live = await tryData<LiveUsageResponse>('/usage/live');
  const { limit, windowSeconds } =
    'data' in live
      ? live.data
      : { limit: PLAN_LIMITS[tenant.plan].requestsPerMinute, windowSeconds: 60 };
  return (
    <>
      <PageHeader
        title="Playground"
        description="Send real requests to the API and watch the rate limit at work. They count towards this workspace’s usage."
      />
      <section className="grid gap-2 rounded-xl border bg-muted/40 p-4 text-sm" aria-label="Your limit">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <PlanBadge plan={tenant.plan} />
          {limit} requests per {windowSeconds} seconds, shared by all keys of {tenant.name}
        </p>
        <p className="max-w-prose text-muted-foreground">
          The limit is a sliding window. The API remembers the time of every request it allowed in the
          last {windowSeconds} seconds, and lets a new one through while there are fewer than {limit}.
          Nothing resets on the full minute: a place comes free {windowSeconds} seconds after the
          request that took it. Blocked requests take no place, and get a 429 with a Retry-After header
          that says how long to wait.
        </p>
      </section>
      <Playground
        keyHint={
          hasPermission(role, 'api_keys:create') ? (
            <>
              Create one under <TextLink href="/api-keys">API keys</TextLink>.
            </>
          ) : (
            'Ask an owner or admin of the workspace for one.'
          )
        }
      />
    </>
  );
}
