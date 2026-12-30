/**
 * How requests are counted in Redis: one hash per minute, `usage:<minute>`, with the fields
 * `<tenantId>|<apiKeyId>|allowed` and `...|blocked`. A minute is its number since 1970, in UTC.
 * The set `usage:buckets` holds the minutes that have a hash, so nothing has to search for them.
 */
export const MINUTE_MS = 60_000;
export const USAGE_MINUTES = 'usage:buckets';

export type Outcome = 'allowed' | 'blocked';

export interface UsageCounts {
  allowed: number;
  blocked: number;
}

export const minuteOf = (time: Date): number => Math.floor(time.getTime() / MINUTE_MS);
export const startOf = (minute: number): Date => new Date(minute * MINUTE_MS);
export const bucketKey = (minute: number): string => `usage:${minute}`;

export const usageField = (tenantId: string, apiKeyId: string, outcome: Outcome): string =>
  `${tenantId}|${apiKeyId}|${outcome}`;

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const FIELD = new RegExp(`^(${UUID})\\|(${UUID})\\|(allowed|blocked)$`);

/** The parts of a field, or null if it is not one. */
export function parseUsageField(
  field: string,
): { tenantId: string; apiKeyId: string; outcome: Outcome } | null {
  const [, tenantId, apiKeyId, outcome] = FIELD.exec(field) ?? [];
  return tenantId && apiKeyId && outcome
    ? { tenantId, apiKeyId, outcome: outcome as Outcome }
    : null;
}
