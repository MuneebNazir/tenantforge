import type { ApiKey, ApiKeyScope } from '@tenantforge/shared';

export const SCOPE_LABELS: Readonly<Record<ApiKeyScope, string>> = {
  'projects:read': 'Read projects',
  'projects:write': 'Create, change and delete projects',
};

/** Keys that were rotated and still work for a while. The API does not rotate those again. */
export function replacedKeyIds(keys: readonly ApiKey[]): ReadonlySet<string> {
  return new Set(keys.flatMap(({ rotatedFrom }) => rotatedFrom ?? []));
}
