import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { RateLimiter } from '../../src/rate-limit/rate-limiter.js';
import { createApiKey, EXACT_COUNTS, startApp, type TestApp } from '../helpers/app.js';
import { emptyDatabase, releaseTogether } from '../helpers/database.js';
import { burst, countByStatus, ping, tenantWithKey } from '../helpers/rate-limit.js';
import { RUNS } from './runs.js';

describe('rate limits under parallel load', () => {
  let t: TestApp;
  let other: TestApp;
  beforeAll(async () => {
    t = await startApp(EXACT_COUNTS);
    other = await startApp(EXACT_COUNTS);
  });
  const skipped = () => [t, other].map(({ app }) => app.get(RateLimiter).skipped);
  let skippedBefore: number[];
  beforeEach(async () => {
    skippedBefore = skipped();
    await emptyDatabase();
  });
  // A request that was let through without Redis would explain a wrong count.
  afterEach(() => expect(skipped()).toEqual(skippedBefore));
  afterAll(async () => {
    await t.app.close();
    await other.app.close();
  });

  it.each(RUNS)('allows exactly 20 of 50 requests on FREE (run %d)', async () => {
    const { key } = await tenantWithKey(t, 'Acme');
    expect(countByStatus(await burst(t, key, 50))).toEqual({ 200: 20, 429: 30 });
  });

  it.each(RUNS)('allows exactly 100 of 120 requests on PRO (run %d)', async () => {
    const { key } = await tenantWithKey(t, 'Acme', 'PRO');
    expect(countByStatus(await burst(t, key, 120))).toEqual({ 200: 100, 429: 20 });
  });

  it.each(RUNS)('counts two API instances and two keys of a tenant together (run %d)', async () => {
    const { agent, key } = await tenantWithKey(t, 'Acme');
    const second = await createApiKey(agent);
    const responses = await releaseTogether(
      () =>
        Promise.all(
          Array.from({ length: 50 }, (_, i) =>
            ping(i % 2 ? t : other, i % 4 < 2 ? key : second.key).then((r) => r),
          ),
        ),
      () => t.inFlight() + other.inFlight() === 50,
    );
    expect(countByStatus(responses)).toEqual({ 200: 20, 429: 30 });
  });

  it.each(RUNS)('lets exactly 5 of 12 logins reach the password check (run %d)', async () => {
    const ATTEMPTS = 12;
    const email = 'ann@example.test';
    await t.signUp(email);
    // Holds every login at the limiter until all of them are there.
    const limiter = t.app.get(RateLimiter);
    const take = limiter.take.bind(limiter);
    let arrived = 0;
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const held = jest.spyOn(limiter, 'take').mockImplementation(async (...args) => {
      if (++arrived === ATTEMPTS) open();
      await gate;
      return take(...args);
    });
    try {
      const responses = await Promise.all(
        Array.from({ length: ATTEMPTS }, () =>
          t.browser().post('/auth/login').send({ email, password: 'wrong password' }).then((r) => r),
        ),
      );
      expect(countByStatus(responses)).toEqual({ 401: 5, 429: 7 });
    } finally {
      held.mockRestore();
    }
  });
});
