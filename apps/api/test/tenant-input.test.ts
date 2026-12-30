import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Body, Controller, Delete, Get, Headers, Module, Param, Post, Query } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { idSchema } from '@tenantforge/shared';
import { z } from 'zod';
import { Public } from '../src/context/access.js';
import { startApp, type TestApp } from './helpers/app.js';
import { lint, LINT_TIMEOUT } from './helpers/lint.js';
import { routesOf, tenantInputs } from './helpers/routes.js';

/**
 * Where a handler may see a tenant id from the client, or the raw request. Do not add to this without
 * a reason of the same kind.
 */
const EXCEPTIONS = [
  // The one route where a client names a tenant. The id only selects one of the user's own
  // memberships; any other id gets 404. See "switch-tenant" in auth/access.test.ts.
  'POST /auth/switch-tenant: body.tenantId',
  // The raw request, for the IP address and the session cookies. ESLint forbids the rest of it.
  'POST /auth/login: request',
  'POST /auth/refresh: request',
  'POST /auth/logout: request',
];

describe('no handler takes a tenant id from the client', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp({}, [DiscoveryModule]);
  });
  afterAll(() => t.app.close());

  it('holds for every route, with switch-tenant as the only exception', () => {
    const routes = routesOf(t);
    expect(routes.length).toBeGreaterThan(30);
    expect(tenantInputs(routes).sort()).toEqual([...EXCEPTIONS].sort());
  });
});

/** Each route breaks the rule in another way. */
@Controller('bad')
class ViolatingController {
  @Public('none')
  @Post('body')
  body(@Body({ schema: z.object({ name: z.string(), tenantId: idSchema }) }) _body: unknown) {}

  @Public('none')
  @Post('nested')
  nested(
    @Body({ schema: z.object({ items: z.array(z.object({ workspace_id: idSchema.optional() })) }) })
    _body: unknown,
  ) {}

  @Public('none')
  @Get('query')
  query(@Query({ schema: z.object({ tenant: z.string().default('') }) }) _query: unknown) {}

  @Public('none')
  @Get('one-query')
  oneQuery(@Query('tenantId', { schema: idSchema }) _id: string) {}

  @Public('none')
  @Get('param/:tenantId')
  param(@Param('tenantId', { schema: idSchema }) _id: string) {}

  @Public('none')
  @Delete('workspaces/:id')
  path(@Param('id', { schema: idSchema }) _id: string) {}

  @Public('none')
  @Post('unchecked')
  unchecked(@Body() _body: unknown) {}

  @Public('none')
  @Post('loose')
  loose(@Body({ schema: z.looseObject({ name: z.string() }) }) _body: unknown) {}

  @Public('none')
  @Get('headers')
  headers(@Headers('x-tenant-id') _id: string) {}

  @Public('none')
  @Post('fine/:id')
  fine(
    @Param('id', { schema: idSchema }) _id: string,
    @Body({ schema: z.object({ name: z.string() }) }) _body: unknown,
  ) {}
}

@Module({ controllers: [ViolatingController] })
class ViolatingModule {}

describe('the check itself', () => {
  it('catches each way a handler could take a tenant id', async () => {
    const t = await startApp({}, [DiscoveryModule, ViolatingModule]);
    try {
      const found = tenantInputs(routesOf(t)).filter((line) => line.includes(' /bad/'));
      expect(found.sort()).toEqual([
        'DELETE /bad/workspaces/:id: path /workspaces/:id',
        'GET /bad/headers: headers.x-tenant-id',
        'GET /bad/one-query: query.tenantId',
        'GET /bad/param/:tenantId: param.tenantId',
        'GET /bad/query: query.tenant',
        'POST /bad/body: body.tenantId',
        'POST /bad/loose: body (any field)',
        'POST /bad/nested: body.items.workspace_id',
        'POST /bad/unchecked: body (no schema)',
      ]);
    } finally {
      await t.app.close();
    }
  });

  it(
    'has a lint rule for the raw request',
    () => {
      const violations = [
        'export const a = (request: Request) => request.body as unknown;',
        'export const b = (req: Request) => req.query.tenantId;',
        'export const c = (request: Request) => request.params.id;',
        'export function d(request: Request) { const { query } = request; return query; }',
        "export const e = (request: Request) => request.headers['x-tenant-id'];",
        "export const f = (request: Request) => request.get('X-Workspace');",
      ];
      const type = "import type { Request } from 'express';\n";
      expect(lint('src/main.ts', type + violations.join('\n'))).toEqual(
        violations.map(() => 'no-restricted-syntax'),
      );
      const allowed = 'export const ok = (request: Request) => [request.ip, request.headers.origin];';
      expect(lint('src/main.ts', type + allowed)).toEqual([]);
    },
    LINT_TIMEOUT,
  );
});
