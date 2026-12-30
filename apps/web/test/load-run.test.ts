import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { type Outcome, type RunOptions, type RunState, startRun } from '@/lib/load-run';

const LATENCY_MS = 10;

/** The API's limiter in short: a request is allowed while fewer than `limit` are in the window. */
class FakeLimiter {
  readonly sentAt: number[] = [];
  aborted = 0;
  private window: number[] = [];

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
  ) {}

  send = (signal: AbortSignal): Promise<Outcome> => {
    const now = Date.now();
    this.sentAt.push(now);
    this.window = this.window.filter((time) => time > now - this.windowMs);
    const allowed = this.window.length < this.limit;
    if (allowed) {
      this.window.push(now);
    }
    return answer(signal, () => this.aborted++, {
      status: allowed ? 200 : 429,
      limit: this.limit,
      remaining: this.limit - this.window.length,
      retryAfterSeconds: allowed
        ? null
        : Math.ceil((this.window[0]! + this.windowMs - now) / 1000),
    });
  };
}

const answer = (signal: AbortSignal, onAbort: () => void, outcome: Outcome) =>
  new Promise<Outcome>((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      onAbort();
      reject(new Error('aborted'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve(outcome);
    }, LATENCY_MS);
    signal.addEventListener('abort', cancel);
  });

const NO_LIMIT_HEADERS = { limit: null, remaining: null, retryAfterSeconds: null };

function run(options: Partial<RunOptions> & Pick<RunOptions, 'send' | 'count'>) {
  const states: RunState[] = [];
  const handle = startRun({
    mode: 'burst',
    perSecond: 1,
    waitAndRetry: false,
    onChange: (state) => states.push(state),
    ...options,
  });
  return { handle, last: () => states.at(-1)!, phases: () => states.map(({ phase }) => phase) };
}

describe('startRun', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    expect(jest.getTimerCount()).toBe(0);
    jest.useRealTimers();
  });

  it('sends a burst at once and counts the answers', async () => {
    const api = new FakeLimiter(20);
    const { last } = run({ count: 30, send: api.send });
    expect(api.sentAt).toHaveLength(30);
    await jest.advanceTimersByTimeAsync(LATENCY_MS);
    expect(last()).toMatchObject({
      phase: 'finished',
      sent: 30,
      allowed: 20,
      blocked: 10,
      failed: 0,
      quota: { limit: 20, remaining: 0 },
      blockedUntil: 1_000_000 + LATENCY_MS + 60_000,
    });
    expect(last().log).toHaveLength(30);
    expect(last().log[0]).toMatchObject({ status: 429, retryAfterSeconds: 60 });
  });

  it('keeps the pace, without waiting for answers', async () => {
    const api = new FakeLimiter(20);
    const { last } = run({ count: 5, mode: 'paced', perSecond: 200, send: api.send });
    await jest.advanceTimersByTimeAsync(100);
    expect(api.sentAt.map((time) => time - 1_000_000)).toEqual([0, 5, 10, 15, 20]);
    expect(last()).toMatchObject({ phase: 'finished', allowed: 5 });
  });

  it('burst: waits for Retry-After, tries one, then sends as many as fit', async () => {
    const api = new FakeLimiter(20);
    const { last, phases } = run({ count: 50, waitAndRetry: true, send: api.send });
    await jest.advanceTimersByTimeAsync(59_000);
    expect(last()).toMatchObject({ phase: 'waiting', allowed: 20, blocked: 30, queued: 30 });
    expect(api.sentAt).toHaveLength(50);

    await jest.advanceTimersByTimeAsync(2000);
    // 20 more were allowed. One more try found the limit reached again.
    expect(last()).toMatchObject({ phase: 'waiting', allowed: 40, blocked: 31, queued: 10 });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(last()).toMatchObject({ phase: 'finished', allowed: 50, blocked: 31, queued: 0 });
    expect(phases()).toContain('waiting');
  });

  it('paced: stops at the first 429 and goes on afterwards', async () => {
    const api = new FakeLimiter(3);
    const { last } = run({ count: 5, mode: 'paced', perSecond: 10, waitAndRetry: true, send: api.send });
    await jest.advanceTimersByTimeAsync(50_000);
    expect(last()).toMatchObject({ phase: 'waiting', allowed: 3, blocked: 1, queued: 2 });
    await jest.advanceTimersByTimeAsync(20_000);
    expect(last()).toMatchObject({ phase: 'finished', allowed: 5, blocked: 1 });
  });

  it('stop cancels the requests in progress and all timers', async () => {
    const api = new FakeLimiter(100);
    const { handle, last } = run({ count: 50, mode: 'paced', perSecond: 1000, send: api.send });
    await jest.advanceTimersByTimeAsync(20);
    const sent = api.sentAt.length;
    handle.stop();
    expect(last()).toMatchObject({ phase: 'stopped', sent, queued: 0 });
    expect(last().cancelled).toBeGreaterThan(5);
    expect(api.aborted).toBe(last().cancelled);
    const stopped = last();
    await jest.advanceTimersByTimeAsync(5000);
    handle.stop();
    expect(last()).toBe(stopped);
    expect(api.sentAt).toHaveLength(sent);
  });

  it('stop also ends the wait for Retry-After', async () => {
    const api = new FakeLimiter(1);
    const { handle, last } = run({ count: 3, waitAndRetry: true, send: api.send });
    await jest.advanceTimersByTimeAsync(1000);
    expect(last().phase).toBe('waiting');
    handle.stop();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(last().phase).toBe('stopped');
    expect(api.sentAt).toHaveLength(3);
  });

  it('gives up when the key is refused', async () => {
    let sent = 0;
    const { last } = run({
      count: 100,
      mode: 'paced',
      perSecond: 50,
      send: () => Promise.resolve({ ...NO_LIMIT_HEADERS, status: ++sent && 401 }),
    });
    await jest.advanceTimersByTimeAsync(5000);
    expect(last()).toMatchObject({ phase: 'refused', failed: 1, allowed: 0 });
    expect(sent).toBe(1);
  });

  it('counts missing answers and other statuses as failed', async () => {
    const statuses = [null, 500, 200];
    const { last } = run({
      count: 3,
      send: () => Promise.resolve({ ...NO_LIMIT_HEADERS, status: statuses.pop()! }),
    });
    await jest.advanceTimersByTimeAsync(1);
    expect(last()).toMatchObject({ phase: 'finished', allowed: 1, failed: 2, skipped: 0 });
  });

  it('notices requests that were let through without being counted', async () => {
    const { last } = run({
      count: 25,
      send: () =>
        Promise.resolve({ status: 200, limit: 20, remaining: 20, retryAfterSeconds: null }),
    });
    await jest.advanceTimersByTimeAsync(1);
    expect(last()).toMatchObject({ phase: 'finished', allowed: 25, blocked: 0, skipped: 25 });
  });

  it('shows the lowest quota of answers that overtake each other', async () => {
    const remaining = [3, 1, 2];
    const { last } = run({
      count: 3,
      send: () =>
        Promise.resolve({
          status: 200,
          limit: 20,
          remaining: remaining.shift()!,
          retryAfterSeconds: null,
        }),
    });
    await jest.advanceTimersByTimeAsync(1);
    expect(last().quota).toEqual({ limit: 20, remaining: 1 });
  });
});
