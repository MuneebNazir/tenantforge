import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { DiscoveryModule } from '@nestjs/core';
import type { Access, OpenTenantSource } from '../src/context/access.js';
import { startApp, type TestApp } from './helpers/app.js';
import { expressRoutes, type Route, routesOf } from './helpers/routes.js';

const MATRIX = resolve(import.meta.dirname, '../../../docs/route-matrix.md');

const OPEN_TENANTS: Record<OpenTenantSource, string> = {
  none: 'none',
  own_memberships: "the user's own memberships",
  requested_membership: "the id in the body, looked up among the user's own memberships",
  invitation: 'the invitation its token belongs to',
  new: 'a new one, with an id made by the server',
};

/** The four answers for a route, as docs/route-matrix.md has them. */
function rowOf({ name, access }: Route): string[] {
  return [`\`${name}\``, ...answers(access)];
}

function answers(access: Access | undefined): [auth: string, right: string, tenant: string] {
  switch (access?.kind) {
    case 'public':
      return ['public', 'none', OPEN_TENANTS[access.tenant]];
    case 'login':
      return ['session', 'any signed-in user', OPEN_TENANTS[access.tenant]];
    case 'member':
      return ['session', 'any role', 'the active membership'];
    case 'permission':
      return ['session', `\`${access.permission}\``, 'the active membership'];
    case 'api_key':
      return ['API key', access.scope ? `scope \`${access.scope}\`` : 'any scope', "the key's row"];
    default:
      throw new Error('This route does not declare who may call it');
  }
}

/** The rows of the table in a Markdown text, without its two header lines. */
function tableRows(markdown: string): string[][] {
  return markdown
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
}

const byRoute = (rows: string[][]) => [...rows].sort((a, b) => a[0]!.localeCompare(b[0]!));

describe('routes', () => {
  let t: TestApp;
  let routes: Route[];
  beforeAll(async () => {
    t = await startApp({}, [DiscoveryModule]);
    routes = routesOf(t);
  });
  afterAll(() => t.app.close());

  it('are exactly those in docs/route-matrix.md, with the same four answers', () => {
    const documented = tableRows(readFileSync(MATRIX, 'utf8'));
    for (const row of documented) {
      expect(row).toHaveLength(4);
      expect(row).not.toContain('');
    }
    expect(byRoute(documented)).toEqual(byRoute(routes.map(rowOf)));
  });

  it('are all found: Express answers no others', () => {
    expect(expressRoutes(t).sort()).toEqual(routes.map(({ name }) => name).sort());
  });

  it('take an API key under /v1 and nowhere else', () => {
    for (const { name, access } of routes) {
      expect([name, access?.kind === 'api_key']).toEqual([name, name.includes(' /v1/')]);
    }
  });
});
