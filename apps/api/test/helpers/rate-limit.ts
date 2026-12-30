import { expect } from '@jest/globals';
import type { Plan } from '@tenantforge/shared';
import type { Response } from 'supertest';
import { createApiKey, switchTo, type TestApp } from './app.js';
import { addTenant, releaseTogether, setPlan } from './database.js';

/** A tenant with an owner's session and an API key. */
export async function tenantWithKey(t: TestApp, name: string, plan: Plan = 'FREE') {
  const { agent, userId } = await t.signUp(`${name.toLowerCase()}@example.test`);
  const tenant = await addTenant(name, { [userId]: 'OWNER' });
  await setPlan(tenant.id, plan);
  await switchTo(agent, tenant);
  const { key } = await createApiKey(agent);
  return { agent, tenant, key };
}

export const ping = (t: TestApp, key: string) => t.client(key).get('/v1/ping');
export const header = (response: Response, name: string) => Number(response.headers[name]);

export function countByStatus(responses: Response[]): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const { status } of responses) counts[status] = (counts[status] ?? 0) + 1;
  return counts;
}

/** Sends `count` requests that are all in progress at once. */
export async function burst(t: TestApp, key: string, count: number): Promise<Response[]> {
  let peak = 0;
  const responses = await releaseTogether(
    () => Promise.all(Array.from({ length: count }, () => ping(t, key).then((r) => r))),
    () => {
      peak = Math.max(peak, t.inFlight());
      return peak === count;
    },
  );
  expect(peak).toBe(count);
  return responses;
}
