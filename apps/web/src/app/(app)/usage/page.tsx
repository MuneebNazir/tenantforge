import type { UsageResponse } from '@tenantforge/shared';
import type { Metadata } from 'next';
import { getData, requireWorkspace } from '@/lib/server/api';
import { Usage } from './usage';

export const metadata: Metadata = { title: 'Usage' };

export default async function UsagePage() {
  await requireWorkspace();
  const [hour, day] = await Promise.all([
    getData<UsageResponse>('/usage?range=1h'),
    getData<UsageResponse>('/usage?range=24h'),
  ]);
  return <Usage initial={{ hour, day }} />;
}
