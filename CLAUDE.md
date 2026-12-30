# TenantForge

A multi-tenant B2B SaaS core. Tenants are isolated by Postgres Row-Level Security (RLS).

Read next: `docs/architecture.md` (schema, policies, roles), `docs/PROGRESS.md` (what is built),
`docs/BUILD_PROMPTS.md` (the build plan; its "Locked decisions" table is not up for change without
asking).

## Stack

Node 24, pnpm workspaces, Turborepo, TypeScript 6 (strict, ESM). NestJS 12 API, Next.js 16 with
Tailwind 4 and shadcn/ui, Drizzle ORM 0.45, Postgres 19, Redis 8, Mailpit. Tests: Jest 30 and
Supertest.

## Commands

First run: `cp .env.example .env`, `docker compose up -d --wait`, `pnpm install`,
`pnpm db:migrate`, `pnpm db:seed`.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Web on 3100, API on 4100, shared package in watch mode |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Across all workspaces |
| `pnpm test` | All tests. Needs the compose services; migrates and uses `tenantforge_test` |
| `pnpm db:generate --name=<name>` | SQL migration from changes in `schema.ts` |
| `pnpm db:generate --custom --name=<name>` | Empty migration for hand-written SQL |
| `pnpm db:migrate`, `pnpm db:seed` | Apply migrations, seed (safe to rerun), as `tf_migrator` |

One API test file: `cd apps/api && pnpm test rls`. Jest prints only a summary when it detects an AI
agent; add `--reporters=default --verbose` to see test names.

Ports are in `.env`: Postgres 5460, Redis 6400, Mailpit 1025 (SMTP) and 8025 (UI). Other projects on
this machine use the default ports, so leave those alone.

## Layout

```
apps/api/src/db/         schema.ts (tables and policies), DbService, GlobalDbService
apps/api/src/config/     environment loading and validation
apps/api/drizzle/        migrations: generated, plus hand-written grants and functions
apps/api/scripts/        migrate and seed
apps/api/test/           integration tests; helpers/fixtures.ts resets the test database
apps/web/src/            Next.js App Router; components/ui is shadcn/ui
packages/shared/src/     zod schemas, permission matrix, plan limits, shared types
docker/postgres/init/    roles, databases and default privileges (runs on an empty volume only)
```

## Rules that are not negotiable

1. The tenant id never comes from client input. It comes from a membership or API key that the
   server looked up.
2. All tenant data goes through `DbService.withTenant`. "My workspaces" uses `withUser`; `users`,
   `refresh_tokens` and the two lookup functions use `GlobalDbService`. Feature code imports from
   `db/index.js` only; ESLint blocks the raw client.
3. Another tenant's id returns 404, never 403: do not reveal that it exists.
4. Tests run as `tf_app` against real Postgres and Redis. Only fixtures and migrations use
   `tf_migrator`. No database mocks.
5. Every table with a `tenant_id` has `.enableRLS()` and a policy. `test/db/catalog.test.ts` checks
   the Postgres catalogs and fails otherwise.
6. Set context with `set_config(..., true)` inside a transaction, never a session-level `SET`.
7. Do not use `FORCE ROW LEVEL SECURITY`, and never connect the API as `tf_migrator`.
8. Never weaken, skip or delete a test to make it pass.

## Conventions

- Relative imports end in `.js` (NodeNext ESM). In API tests import `jest`, `describe` and so on
  from `@jest/globals`.
- Do not edit a migration that has been pushed; add a new one.
- New environment variables go in `.env.example`, `apps/api/src/config/env.ts` and the task's
  `passThroughEnv` in `turbo.json` (Turborepo hides undeclared variables).
- Dependency install scripts are blocked; allow one in `pnpm-workspace.yaml` only if it is needed.
