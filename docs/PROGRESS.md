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

## Prompt 2: auth, roles, members and invitations (done, 30 Dec 2026)

### Built

- Permission matrix corrected to the spec (MEMBER may delete projects) and extended with
  `owners:manage`, which only OWNER has.
- One error shape and zod validation for every route.
- Signup, login, logout, rotating refresh tokens with reuse detection, `/auth/me`, switch-tenant.
- Origin, auth and permission guards; the request context in AsyncLocalStorage.
- Workspaces, members with the owner rules, invitations by email, projects, audit log.

The auth flow, the route list and the reasons behind them are in `docs/architecture.md`.

### Commits

1. P2: permission matrix, tested cell by cell
2. P2: one error shape and request validation
3. P2: signup, login and rotating refresh tokens
4. P2: request context, access guards and workspace switching
5. P2: workspaces and audit writes
6. P2: members and owner rules
7. P2: invitations by email
8. P2: projects
9. P2: audit log endpoint
10. P2: auth and access docs
11. P2: progress log

### VERIFY, from a fresh volume

| Step | Result |
| --- | --- |
| 1. Lint, typecheck, build | Pass, without the Turborepo cache |
| 2. Every cell of the permission matrix | Pass: 60 cells (20 permissions, 3 roles); 76 shared tests in all |
| 3. End-to-end tests as `tf_app` (a to j) | Pass: 132 API tests; the owner race ran 20 times |
| 4. One invite through the running API | Pass: read back from Mailpit's API |
| 5. `docs/architecture.md` | Updated |

Commits 1 to 10 were also each installed, linted, typechecked, built and tested in a clean clone.

### Decisions where the prompt was open

- A missing Origin is rejected, and the check also covers signup and login.
- Switching to a tenant the user is not in answers 404, like any other tenant's id.
- Signup signs the user in. Creating a workspace or accepting an invitation does not switch to it.
- Resend replaces the invitation, so its id changes and the old link answers 410.
- An invitation whose email fails is kept, and the answer is 502 `EMAIL_NOT_SENT`.
- Leaving and resending are written to the audit log too.
- Signing in opens the workspace joined first. The seed gives memberships distinct join times, so
  `owner@acme.test` always lands in Acme.

### For later prompts

- Set `REFRESH_COOKIE_PATH=/api/auth` once the browser calls the API through `/api/*`.
- The dashboard must not run two refreshes at once: the second counts as reuse and ends the session.
- API keys and rate limiting plug in where the code says "Milestone 3". Login does not depend on Redis
  yet; "login rejects when Redis is down" comes with rate limiting.

### Known and deferred

- No endpoint deletes a tenant. The permission exists, but Prompt 2 does not list a route.
- Expired refresh tokens and closed invitations are never deleted.
- Email addresses are not verified at signup, and signup reveals whether an email is taken.
- `GET /projects` and `GET /members` are not paginated; the audit log is.
