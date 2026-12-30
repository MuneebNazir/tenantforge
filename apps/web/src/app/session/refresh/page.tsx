import type { Metadata } from 'next';
import { safePath } from '@/lib/safe-path';
import { RefreshSession } from './refresh-session';

export const metadata: Metadata = { title: 'One moment' };

/** Server components send the browser here when the access token has expired. */
export default async function RefreshPage({ searchParams }: PageProps<'/session/refresh'>) {
  return <RefreshSession next={safePath((await searchParams).next)} />;
}
