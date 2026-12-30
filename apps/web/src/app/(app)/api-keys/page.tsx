import { type ApiKey, hasPermission } from '@tenantforge/shared';
import type { Metadata } from 'next';
import { NoAccess } from '@/components/no-access';
import { getData, requireWorkspace } from '@/lib/server/api';
import { ApiKeys } from './api-keys';

export const metadata: Metadata = { title: 'API keys' };

export default async function ApiKeysPage() {
  const { role } = await requireWorkspace();
  if (!hasPermission(role, 'api_keys:read')) {
    return <NoAccess title="API keys" />;
  }
  const { apiKeys } = await getData<{ apiKeys: ApiKey[] }>('/api-keys');
  return <ApiKeys apiKeys={apiKeys} role={role} />;
}
