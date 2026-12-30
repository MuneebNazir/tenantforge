/** Sends a number of requests to a rate-limited API and keeps track of the answers. */

/** What one request came back with. */
export interface Outcome {
  /** Null if there was no answer at all. */
  status: number | null;
  /** From X-RateLimit-Limit and X-RateLimit-Remaining. */
  limit: number | null;
  remaining: number | null;
  /** From Retry-After. */
  retryAfterSeconds: number | null;
}

export interface LogEntry extends Outcome {
  id: number;
  /** Which request, from 1. A request that is sent again keeps its number. */
  request: number;
  /** When the answer came, in milliseconds. */
  time: number;
}

export type Phase = 'running' | 'waiting' | 'finished' | 'stopped' | 'refused';

export interface RunState {
  /** `refused`: the API does not accept the key, so the rest was not sent. */
  phase: Phase;
  /** Requests sent, repeats included. */
  sent: number;
  allowed: number;
  blocked: number;
  /** Any other status, or no answer. */
  failed: number;
  /** In progress when the run was stopped. */
  cancelled: number;
  /** Allowed without being counted: the API does that while its Redis does not answer. */
  skipped: number;
  /** Requests that still have to be sent. */
  queued: number;
  quota: { limit: number; remaining: number } | null;
  /** The end of the latest Retry-After, in milliseconds. */
  blockedUntil: number | null;
  /** Newest first. */
  log: readonly LogEntry[];
}

export interface RunOptions {
  count: number;
  mode: 'burst' | 'paced';
  /** For `paced`. */
  perSecond: number;
  /** Be a well-behaved client: after a 429, send nothing until Retry-After has passed, then repeat. */
  waitAndRetry: boolean;
  /** Must not reject, except when the signal aborts it. */
  send: (signal: AbortSignal) => Promise<Outcome>;
  onChange: (state: RunState) => void;
}

export interface Run {
  /** Cancels the requests in progress and sends no more. */
  stop: () => void;
}

const MAX_LOG = 500;

/** The first requests are sent before this returns. In burst mode that is all of them. */
export function startRun(options: RunOptions): Run {
  const { count, mode, perSecond, waitAndRetry, send, onChange } = options;
  const intervalMs = 1000 / perSecond;
  const abort = new AbortController();
  const queue = Array.from({ length: count }, (_, i) => i + 1);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight = 0;
  let nextId = 1;
  /** How many may be sent together. After a block one goes first; its answer says how many fit. */
  let room = count;
  /** When the answer behind `quota` came. */
  let quotaTime = 0;
  let state: RunState = {
    phase: 'running',
    sent: 0,
    allowed: 0,
    blocked: 0,
    failed: 0,
    cancelled: 0,
    skipped: 0,
    queued: count,
    quota: null,
    blockedUntil: null,
    log: [],
  };

  const over = () => state.phase !== 'running' && state.phase !== 'waiting';
  function update(change: Partial<RunState>) {
    state = { ...state, ...change, queued: queue.length };
    onChange(state);
  }
  function schedule(delayMs: number) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      pump();
    }, delayMs);
  }

  /** Sends what may be sent now, and plans the next step. */
  function pump() {
    if (over() || queue.length === 0) {
      return;
    }
    const waitMs = waitAndRetry ? (state.blockedUntil ?? 0) - Date.now() : 0;
    if (waitMs > 0) {
      update({ phase: 'waiting' });
      schedule(waitMs);
      return;
    }
    if (mode === 'paced') {
      launch(1);
      if (queue.length > 0) {
        schedule(intervalMs);
      }
    } else {
      launch(room);
    }
  }

  function launch(limit: number) {
    const batch = queue.splice(0, limit);
    inFlight += batch.length;
    update({ phase: 'running', sent: state.sent + batch.length });
    for (const request of batch) {
      const sentAt = Date.now();
      send(abort.signal).then(
        (outcome) => receive(request, sentAt, outcome),
        // Only stop() makes it reject, and that has already counted it.
        () => undefined,
      );
    }
  }

  function receive(request: number, sentAt: number, outcome: Outcome) {
    if (over()) {
      return;
    }
    inFlight--;
    const time = Date.now();
    const { status, limit, remaining } = outcome;
    const change: Partial<RunState> = {
      log: [{ ...outcome, id: nextId++, request, time }, ...state.log].slice(0, MAX_LOG),
    };
    if (limit !== null && remaining !== null) {
      // Answers can overtake each other. Of requests under way together, the lowest is the latest.
      const overlaps = state.quota?.limit === limit && sentAt <= quotaTime;
      change.quota = {
        limit,
        remaining: overlaps ? Math.min(remaining, state.quota!.remaining) : remaining,
      };
      quotaTime = time;
    }

    if (status === 200) {
      change.allowed = state.allowed + 1;
      // A counted request always leaves less than the whole limit.
      change.skipped = state.skipped + (limit !== null && remaining === limit ? 1 : 0);
      room = Math.max(remaining ?? 1, 1);
    } else if (status === 429) {
      change.blocked = state.blocked + 1;
      const until = time + (outcome.retryAfterSeconds ?? 1) * 1000;
      change.blockedUntil = Math.max(state.blockedUntil ?? 0, until);
      room = 1;
      if (waitAndRetry) {
        queue.push(request);
      }
    } else {
      change.failed = state.failed + 1;
      if (status === 401) {
        // No other request would fare better.
        queue.length = 0;
      }
    }

    update(change);
    if (inFlight === 0 && queue.length === 0) {
      clearTimeout(timer);
      update({ phase: state.log.some((entry) => entry.status === 401) ? 'refused' : 'finished' });
    } else if (mode === 'burst' ? inFlight === 0 : timer === undefined && queue.length > 0) {
      pump();
    }
  }

  pump();
  return {
    stop() {
      if (over()) {
        return;
      }
      clearTimeout(timer);
      queue.length = 0;
      update({ phase: 'stopped', cancelled: inFlight });
      abort.abort();
    },
  };
}
