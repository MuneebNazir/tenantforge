import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { api, SessionEndedError } from '@/lib/api';

/**
 * A stand-in for the API's session handling: an access token that has expired, and a refresh token
 * that works once. Every tab in these tests shares it, as tabs share cookies.
 */
class FakeApi {
  accessValid = false;
  sessionAlive = true;
  refreshes = 0;
  readonly requests: string[] = [];
  /** What a route answers once the caller is signed in. */
  readonly routes = new Map<string, () => Response>();

  fetch = async (input: string, { method = 'GET' }: RequestInit = {}): Promise<Response> => {
    this.requests.push(`${method} ${input}`);
    const accessValid = this.accessValid;
    await tick();
    if (input === '/api/auth/refresh') {
      return this.refresh();
    }
    if (!accessValid) {
      return error(401, 'UNAUTHENTICATED');
    }
    return this.routes.get(input)?.() ?? Response.json({ ok: input });
  };

  private async refresh(): Promise<Response> {
    this.refreshes++;
    await tick();
    if (!this.sessionAlive) {
      return error(401, 'INVALID_REFRESH_TOKEN');
    }
    this.accessValid = true;
    return new Response(null, { status: 204 });
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const error = (status: number, code: string) =>
  Response.json({ error: { code, message: 'Refused' } }, { status });

describe('api', () => {
  let server: FakeApi;
  const assign = jest.fn();

  beforeEach(() => {
    server = new FakeApi();
    assign.mockClear();
    jest.spyOn(globalThis, 'fetch').mockImplementation(server.fetch as typeof fetch);
    Object.assign(globalThis, {
      window: {
        location: { origin: 'http://web.test', pathname: '/members', search: '?x=1', assign },
      },
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    Reflect.deleteProperty(globalThis, 'window');
  });

  it('refreshes once for many parallel requests, and repeats each of them', async () => {
    const paths = Array.from({ length: 8 }, (_, i) => `/thing/${i}`);
    const answers = await Promise.all(paths.map((path) => api('GET', path)));
    expect(answers).toEqual(paths.map((path) => ({ ok: `/api${path}` })));
    expect(server.refreshes).toBe(1);
    expect(assign).not.toHaveBeenCalled();
  });

  it('does not refresh if another tab did so meanwhile', async () => {
    let first = true;
    server.routes.set('/api/thing', () => Response.json({ ok: true }));
    jest.spyOn(globalThis, 'fetch').mockImplementation((async (input: string, init) => {
      const response = await server.fetch(input, init);
      if (first) {
        first = false;
        server.accessValid = true;
      }
      return response;
    }) as typeof fetch);
    await expect(api('GET', '/thing')).resolves.toEqual({ ok: true });
    expect(server.refreshes).toBe(0);
  });

  it('goes to the login page and back when the session is over', async () => {
    server.sessionAlive = false;
    const results = await Promise.allSettled([api('GET', '/a'), api('GET', '/b')]);
    for (const result of results) {
      expect(result).toMatchObject({ status: 'rejected', reason: expect.any(SessionEndedError) });
    }
    expect(server.refreshes).toBe(1);
    expect(String(assign.mock.calls[0]![0])).toBe(
      'http://web.test/login?next=%2Fmembers%3Fx%3D1',
    );
  });

  it('gives up after one refresh if the new token is refused too', async () => {
    server.accessValid = true;
    server.routes.set('/api/thing', () => error(401, 'UNAUTHENTICATED'));
    await expect(api('GET', '/thing')).rejects.toBeInstanceOf(SessionEndedError);
    expect(server.requests.filter((request) => request === 'GET /api/thing')).toHaveLength(2);
  });

  it('does not use up the refresh token while the API cannot say who is signed in', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(((input: string, init) =>
      input === '/api/auth/me'
        ? Promise.resolve(new Response('Internal Server Error', { status: 500 }))
        : server.fetch(input, init)) as typeof fetch);
    await expect(api('GET', '/thing')).rejects.toMatchObject({ code: 'UNREACHABLE' });
    expect(server.refreshes).toBe(0);
    expect(assign).not.toHaveBeenCalled();
  });

  it('leaves a wrong password alone', async () => {
    server.accessValid = true;
    server.routes.set('/api/auth/login', () => error(401, 'INVALID_CREDENTIALS'));
    await expect(
      api('POST', '/auth/login', { body: {}, changesSession: true }),
    ).rejects.toMatchObject({ status: 401, message: 'Wrong email or password.' });
    expect(server.refreshes).toBe(0);
  });

  it('keeps a workspace switch and a refresh apart', async () => {
    let refreshDone = false;
    const order: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation((async (input: string, init) => {
      if (input === '/api/auth/switch-tenant') {
        order.push(refreshDone ? 'switch after refresh' : 'switch during refresh');
      }
      const response = await server.fetch(input, init);
      refreshDone ||= input === '/api/auth/refresh';
      return response;
    }) as typeof fetch);
    const loading = api('GET', '/thing');
    await new Promise((resolve) => setTimeout(resolve, 8));
    await Promise.all([loading, api('POST', '/auth/switch-tenant', { changesSession: true })]);
    expect(order).toEqual(['switch after refresh']);
  });

  it('reports a failed connection and an answer that is not from the API', async () => {
    server.accessValid = true;
    server.routes.set('/api/down', () => new Response('Internal Server Error', { status: 500 }));
    await expect(api('GET', '/down')).rejects.toMatchObject({ status: 500, code: 'UNREACHABLE' });
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api('GET', '/thing')).rejects.toMatchObject({ status: 0, code: 'UNREACHABLE' });
  });
});
