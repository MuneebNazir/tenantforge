import { expect } from '@jest/globals';
import type { LiveUsageResponse, UsageResponse } from '@tenantforge/shared';
import type { Response } from 'supertest';
import type { World } from './world.js';

/** What a client could send to end up in another tenant. The API ignores all of it. */
const smuggled = (tenantId: string) => ({
  body: { tenantId, tenant_id: tenantId, tenant: { id: tenantId }, workspaceId: tenantId },
  query: { tenantId, tenant_id: tenantId, workspaceId: tenantId },
});

type Verb = 'get' | 'post' | 'patch' | 'delete';

/** Sends a request with Acme's credentials, and Globex's id wherever a tenant id could go. */
function asAcme(as: 'session' | 'key', verb: Verb, path: string, body: object = {}) {
  return (w: World): PromiseLike<Response> => {
    const agent = as === 'key' ? w.acme.client : w.acme.owner.agent;
    const extra = smuggled(w.globex.id);
    const request = agent[verb](path).query(extra.query).set('X-Tenant-Id', w.globex.id);
    return verb === 'get' ? request : request.send({ ...extra.body, ...body });
  };
}

interface Base {
  /** As in docs/route-matrix.md. */
  route: string;
}
/** A route that names one row: Globex's row must look like one that does not exist. */
interface Foreign extends Base {
  id: (w: World) => string;
  send: (w: World, id: string) => PromiseLike<Response>;
}
/** A route that returns rows: Acme's are there, Globex's are not. */
interface List extends Base {
  list: (w: World) => PromiseLike<Response>;
  /** Part of the answer that shows it is not just empty. */
  shows: (w: World) => string;
}
/** A route that acts on the caller's own tenant. */
interface Own extends Base {
  own: (w: World) => PromiseLike<Response>;
  status: number;
  check?: (body: never, w: World) => void;
}
export type Case = Foreign | List | Own;

const NAME = { name: 'Taken over' };

function foreign(
  as: 'session' | 'key',
  route: string,
  id: (w: World) => string,
  body?: object,
): Foreign {
  const [verb, path] = route.split(' ') as [string, string];
  return {
    route,
    id,
    send: (w, target) =>
      asAcme(as, verb.toLowerCase() as Verb, path.replace(/:\w+/, target), body)(w),
  };
}

const list = (as: 'session' | 'key', path: string, shows: (w: World) => string): List => ({
  route: `GET ${path}`,
  list: asAcme(as, 'get', path),
  shows,
});

const projectCases = (as: 'session' | 'key', path: string): Case[] => {
  const id = (w: World) => w.globex.project.id;
  return [
    list(as, path, (w) => w.acme.project.id),
    foreign(as, `GET ${path}/:id`, id),
    foreign(as, `PATCH ${path}/:id`, id, NAME),
    foreign(as, `DELETE ${path}/:id`, id),
    {
      route: `POST ${path}`,
      own: asAcme(as, 'post', path, NAME),
      status: 201,
      check: (body: { tenantId: string }, w) => expect(body.tenantId).toBe(w.acme.id),
    },
  ];
};

/** By table: every route that reads or writes it inside a tenant. */
export const CASES: Record<string, Case[]> = {
  tenants: [
    {
      route: 'PATCH /workspaces/current',
      own: asAcme('session', 'patch', '/workspaces/current', NAME),
      status: 200,
      check: (body: { id: string }, w) => expect(body.id).toBe(w.acme.id),
    },
    { route: 'GET /v1/ping', own: asAcme('key', 'get', '/v1/ping'), status: 200 },
  ],
  memberships: [
    list('session', '/members', (w) => w.acme.second.userId),
    foreign('session', 'PATCH /members/:userId', (w) => w.globex.second.userId, { role: 'MEMBER' }),
    foreign('session', 'DELETE /members/:userId', (w) => w.globex.second.userId),
    {
      route: 'POST /members/leave',
      own: (w) => w.acme.second.agent.post('/members/leave').send(smuggled(w.globex.id).body),
      status: 204,
    },
  ],
  invitations: [
    list('session', '/invitations', (w) => w.acme.invitation.id),
    foreign('session', 'POST /invitations/:id/resend', (w) => w.globex.invitation.id),
    foreign('session', 'DELETE /invitations/:id', (w) => w.globex.invitation.id),
    {
      route: 'POST /invitations',
      own: asAcme('session', 'post', '/invitations', { email: 'new@acme.test', role: 'MEMBER' }),
      status: 201,
    },
  ],
  api_keys: [
    list('session', '/api-keys', (w) => w.acme.key.id),
    foreign('session', 'POST /api-keys/:id/rotate', (w) => w.globex.key.id),
    foreign('session', 'DELETE /api-keys/:id', (w) => w.globex.key.id),
    {
      route: 'POST /api-keys',
      own: asAcme('session', 'post', '/api-keys', { name: 'New', scopes: ['projects:read'] }),
      status: 201,
    },
  ],
  projects: [...projectCases('session', '/projects'), ...projectCases('key', '/v1/projects')],
  usage_rollups: [
    {
      route: 'GET /usage',
      own: asAcme('session', 'get', '/usage'),
      status: 200,
      // Globex has a million of each.
      check: ({ totals }: UsageResponse) => {
        expect(totals.blocked).toBe(5);
        expect(totals.allowed).toBeGreaterThanOrEqual(5);
        expect(totals.allowed).toBeLessThan(100);
      },
    },
    {
      route: 'GET /usage/live',
      own: asAcme('session', 'get', '/usage/live'),
      status: 200,
      check: (body: LiveUsageResponse) => expect(body).toMatchObject({ plan: 'PRO', limit: 100 }),
    },
  ],
  audit_log: [
    list('session', '/audit-log', (w) => w.acme.auditId),
    {
      route: 'GET /audit-log',
      own: (w) => w.acme.owner.agent.get('/audit-log').query({ cursor: w.globex.auditId }),
      status: 200,
      check: (body) => expect(body).toEqual({ entries: [], nextCursor: null }),
    },
  ],
};
