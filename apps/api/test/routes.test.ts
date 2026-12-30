import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { RequestMethod, type Type } from '@nestjs/common';
import { DiscoveryModule, DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { ACCESS, type Access } from '../src/context/access.js';
import { startApp, type TestApp } from './helpers/app.js';

let t: TestApp;
beforeAll(async () => {
  t = await startApp({}, [DiscoveryModule]);
});
afterAll(() => t.app.close());

/** Every route in the API and who may call it. A new route has to be added here. */
const ROUTES = {
  'GET /health': 'public',
  'POST /auth/signup': 'public',
  'POST /auth/login': 'public',
  'POST /auth/refresh': 'public',
  'POST /auth/logout': 'public',
  'GET /auth/me': 'login',
  'POST /auth/switch-tenant': 'login',
  'GET /workspaces': 'login',
  'POST /workspaces': 'login',
  'PATCH /workspaces/current': 'tenant:update',
  'GET /members': 'members:read',
  'PATCH /members/:userId': 'members:update',
  'DELETE /members/:userId': 'members:remove',
  'POST /members/leave': 'member',
  'GET /invitations': 'invitations:read',
  'POST /invitations': 'invitations:create',
  'POST /invitations/:id/resend': 'invitations:create',
  'DELETE /invitations/:id': 'invitations:revoke',
  'GET /invitations/preview': 'public',
  'POST /invitations/accept': 'login',
  'GET /projects': 'projects:read',
  'POST /projects': 'projects:create',
  'GET /projects/:id': 'projects:read',
  'PATCH /projects/:id': 'projects:update',
  'DELETE /projects/:id': 'projects:delete',
  'GET /api-keys': 'api_keys:read',
  'POST /api-keys': 'api_keys:create',
  'POST /api-keys/:id/rotate': 'api_keys:rotate',
  'DELETE /api-keys/:id': 'api_keys:revoke',
  'GET /usage': 'usage:read',
  'GET /usage/live': 'usage:read',
  'GET /audit-log': 'audit_log:read',
  'GET /v1/ping': 'api_key',
  'GET /v1/projects': 'api_key projects:read',
  'POST /v1/projects': 'api_key projects:write',
  'GET /v1/projects/:id': 'api_key projects:read',
  'PATCH /v1/projects/:id': 'api_key projects:write',
  'DELETE /v1/projects/:id': 'api_key projects:write',
};

it('exposes exactly the expected routes, each with its access rule', () => {
  const reflector = t.app.get(Reflector);
  const scanner = new MetadataScanner();
  const found: Record<string, string> = {};
  for (const { metatype } of t.app.get(DiscoveryService).getControllers()) {
    const controller = metatype as Type;
    const prefix = Reflect.getMetadata('path', controller) as string;
    const prototype = controller.prototype as Record<string, () => unknown>;
    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = prototype[name]!;
      const method = Reflect.getMetadata('method', handler) as RequestMethod | undefined;
      if (method === undefined) continue;
      const path = Reflect.getMetadata('path', handler) as string;
      const access = reflector.getAllAndOverride<Access | undefined>(ACCESS, [handler, controller]);
      found[`${RequestMethod[method]} /${[prefix, path].filter((part) => part !== '/').join('/')}`] =
        describeAccess(access);
    }
  }
  expect(found).toEqual(ROUTES);
  // API keys open /v1 and nothing else.
  for (const [route, access] of Object.entries(found)) {
    expect([route, access.split(' ')[0] === 'api_key']).toEqual([route, route.includes(' /v1/')]);
  }
});

function describeAccess(access: Access | undefined): string {
  switch (access?.kind) {
    case 'permission':
      return access.permission;
    case 'api_key':
      return [access.kind, access.scope].filter(Boolean).join(' ');
    default:
      return String(access?.kind);
  }
}
