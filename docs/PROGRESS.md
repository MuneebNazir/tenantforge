# Progress

## Prompt 1: monorepo, Docker, schema and RLS (done, 30 Dec 2026)

### Built

- pnpm and Turborepo workspace with strict TypeScript and ESLint.
- `packages/shared`: zod schemas, role/permission matrix, plan limits, shared types.
- `apps/api`: NestJS with `GET /health`. `apps/web`: Next.js, Tailwind and shadcn/ui with one
  placeholder page.
- Docker Compose: Postgres, Redis and Mailpit, all with healthchecks. An init script creates
  `tf_migrator`, `tf_app` and both databases.
- The full schema with RLS policies, grants and the two lookup functions.
- `DbService` (`withTenant`, `withUser`) and `GlobalDbService`, with a lint rule against using the raw
  client elsewhere.
- Seed data, safe to rerun.

### Commits

1. P1: workspace tooling and shared package
2. P1: API and web scaffolds
3. P1: compose and database roles
4. P1: schema, policies and lookup functions
5. P1: DB access layer and RLS tests
6. P1: health endpoint
7. P1: seed data
8. P1: project docs
9. P1: progress log

### VERIFY, from fresh volumes

| Step | Result |
| --- | --- |
| 1. Compose services | Pass: all three healthy |
| 2. Install, migrate, seed | Pass |
| 3. Lint, typecheck, build | Pass |
| 4. Integration tests as `tf_app` (a to g) | Pass: 32 API tests, 15 shared tests |
| 5. `GET /health` | Pass: 200, `{"status":"ok","database":"up","redis":"up"}` |

Commits 1 to 8 were also each installed, linted, typechecked, built and tested in a clean clone.

### Changes from the prompt

- Policies wrap `current_setting` in `NULLIF(..., '')`: the setting is an empty string, not NULL, after
  a transaction-local value ends.
- The user-based policies on `memberships` and `tenants` apply only when no tenant is set, so
  `withTenant` never shows a user's other workspaces.
- `.enableRLS()` instead of `pgTable.withRLS`, which exists only in the Drizzle 1.0 release candidate.
- TypeScript 6.0.3, because typescript-eslint and ts-jest do not support 7.
- NestJS 12.7.6 and tsx 4.23.16: newer releases were under a day old, inside pnpm's minimum release
  age.
- Host ports avoid the defaults, which other projects on this machine use.

### Known and deferred

- The contents of the permission matrix are a first proposal, since Prompt 1 does not list them. Check
  them against Prompt 2.
- eslint-config-next's plugins do not declare ESLint 10 support yet, and a NestJS CLI dependency wants
  a newer chokidar. `pnpm install` warns about both; lint and build work.
- Forwarding `/api/*` from Next.js to the API belongs to a later prompt.
