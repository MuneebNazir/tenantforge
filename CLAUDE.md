# TenantForge

A multi-tenant B2B SaaS core. Tenants are isolated by Postgres Row-Level Security (RLS).

Read next: `docs/architecture.md` (schema, policies, roles), `docs/PROGRESS.md` (what is built),
`docs/deploy.md` (images and production settings),
`docs/BUILD_PROMPTS.md` (the build plan; its "Locked decisions" table is not up for change without
asking).

## Stack

Node 24, pnpm workspaces, Turborepo, TypeScript 6 (strict, ESM). NestJS 12 API, Next.js 16 with
Tailwind 4 and shadcn/ui, Drizzle ORM 0.45, Postgres 19, Redis 8, Mailpit. Sessions: jose and
nestjs-cls. Redis client: ioredis. Email: nodemailer. Tests: Jest 30, Supertest
and Playwright.

## Commands

First run: `pnpm bootstrap`, which is `cp .env.example .env`, `pnpm install`, `docker compose up -d --wait`,
`pnpm db:migrate` and `pnpm db:seed`. It is safe to repeat.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Web on 3100, API on 4100, shared package in watch mode |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Across all workspaces |
| `pnpm test` | All tests. Needs the compose services; migrates and uses `tenantforge_test` |
| `pnpm test:e2e` | Browser tests (Playwright) against the production builds, which it makes first. Needs the compose services, ports 3100 and 4100 free, and once `cd apps/web && pnpm exec playwright install chromium`. Seeds and uses `tenantforge_test` |
| `pnpm screenshots` | Retakes `docs/screenshots` with Playwright, in the same way. Look at the pictures before you commit them |
| `pnpm db:generate --name=<name>` | SQL migration from changes in `schema.ts` |
| `pnpm db:generate --custom --name=<name>` | Empty migration for hand-written SQL |
| `pnpm db:explain` | Query plans of `/v1` with 100,000 projects, in a database of its own that it drops again. Needs the compose services |
| `pnpm db:migrate`, `pnpm db:seed` | Apply migrations, seed (safe to rerun), as `tf_migrator` |

One API test file: `cd apps/api && pnpm test rls`. Jest prints only a summary when it detects an AI
agent; add `--reporters=default --verbose` to see test names.
One browser test file: `pnpm build`, then `cd apps/web && pnpm exec playwright test forwarding`. Do not run
the browser tests and `pnpm test` at the same time: they share the test database and Redis.

Ports are in `.env`: Postgres 5460, Redis 6400, Mailpit 1025 (SMTP) and 8025 (UI). Other projects on
this machine use the default ports, so leave those alone.

## Layout

```
apps/api/src/db/         schema.ts (tables and policies), DbService, GlobalDbService, migrate.ts
apps/api/src/config/     environment loading and validation
apps/api/src/context/    access decorators, RequestContext, TenantDb
apps/api/src/auth/       sessions, cookies, API key lookup, the global guards
apps/api/src/redis/      the connection, FastRedis (100 ms deadline), lua/sliding-window.lua
apps/api/src/rate-limit/ the limiter, its guard, the plan limits
apps/api/src/v1/         the public API, for API keys only
apps/api/src/usage/      counting /v1 requests, the flush to Postgres, usage routes
apps/api/src/logging/    AppLogger, which masks secrets
apps/api/src/http/       error shape, request validation
apps/api/src/<feature>/  workspaces, members, invitations, api-keys, projects, audit, mail
apps/api/drizzle/        migrations: generated, plus hand-written grants and functions
apps/api/scripts/        seed, explain
apps/api/test/           integration tests; helpers/ has the test app and database helpers
apps/web/src/            Next.js App Router; components/ui is shadcn/ui
apps/web/src/proxy.ts    runs before every page (no session cookie, no page) and every /api request (who is calling)
apps/web/src/lib/        api.ts and session.ts for the browser, server/api.ts for server components
apps/web/e2e/            browser tests; support/ starts from a freshly seeded test database;
                         screenshots/ is a Playwright project of its own
packages/shared/src/     zod schemas, permission matrix, plan limits, shared types
docker/postgres/init/    roles, databases and default privileges (runs on an empty volume only)
```

## Rules that are not negotiable

1. The tenant id never comes from client input. It comes from a membership or API key that the
   server looked up. `/auth/switch-tenant` takes an id only to look it up among the user's own
   memberships.
2. All tenant data goes through `DbService.withTenant`; feature services reach it with
   `TenantDb.run`, or `TenantDb.runAsUser` where only a signed-in user may act.
   "My workspaces" uses `withUser`; `users`, `refresh_tokens` and the two lookup functions use
   `GlobalDbService`. Feature code imports from `db/index.js` only; ESLint blocks the raw client.
3. Another tenant's id returns 404, never 403: do not reveal that it exists.
4. Tests run as `tf_app` against real Postgres and Redis. Only fixtures and migrations use
   `tf_migrator`. No database mocks.
5. Every table with a `tenant_id` has `.enableRLS()` and a policy. `test/db/catalog.test.ts` checks
   the Postgres catalogs and fails otherwise. `test/isolation` also fails until the table and its
   routes have cases in `test/isolation/cases.ts`.
6. Set context with `set_config(..., true)` inside a transaction, never a session-level `SET`.
7. Do not use `FORCE ROW LEVEL SECURITY`, and never connect the API as `tf_migrator`.
8. Never weaken, skip or delete a test to make it pass.
9. Never log a token, password, cookie, API key or link that contains one.
10. `/v1` takes API keys only, every other route the session cookie only. An API key has no user and no
    role.

## Conventions

- Relative imports end in `.js` (NodeNext ESM). In API tests import `jest`, `describe` and so on
  from `@jest/globals`.
- A request may only wait for Redis through `FastRedis`, and must work out what to do when it fails.
- Tests that count allowed requests exactly start the app with `EXACT_COUNTS`; otherwise a slow Redis lets some
  through uncounted.
- Race tests are in `test/concurrency`. They make the requests overlap with `raceForLock`, and run 10 times each.
- Tests that sign in more than 5 times with one email need an empty Redis: `emptyDatabase()` clears both.
- Every route has one access decorator from `context/access.ts` and a row in `docs/route-matrix.md`, which
  `test/routes.test.ts` compares with the running API. No handler input may name a tenant
  (`test/tenant-input.test.ts`).
- Validate input with `@Body({ schema })`, `@Query({ schema })` or `@Param('id', { schema })`, using zod
  schemas from `packages/shared`.
- Throw Nest's HTTP exceptions with an `errorCode`; the error filter builds the response.
- Record audited actions with `AuditService.record(tx, ...)` in the action's own transaction.
- Do not edit a migration that has been pushed; add a new one.
- New environment variables go in `.env.example`, `apps/api/.env.example` or `apps/web/.env.example` (a test compares
  them with the code), `apps/api/src/config/env.ts` and the task's
  `passThroughEnv` in `turbo.json` (Turborepo hides undeclared variables). Tests use the fixed values in
  `test/setup/test-env.mjs`.
- In the web app, call the API with `getData` in server components and `api` in the browser. Both handle a
  401. Refresh a session only through `ensureSession`: two refreshes at once end it.
- `next build` saves `API_INTERNAL_URL` as the destination of `/api/*`, so set it for the build as well.
- Take a caller's address from `ClientAddress`, never from `request.ip` or a header.
- A new version of Node or of a compose service goes in `.github` and the Dockerfiles as well
  (`test/config/versions.test.ts`).
- Dependency install scripts are blocked; allow one in `pnpm-workspace.yaml` only if it is needed.
