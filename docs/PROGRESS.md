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

## Prompt 3: API keys, rate limiter and usage metering (done, 30 Dec 2026)

### Built

- API keys with scopes: create, list, rotate with an optional grace period, revoke. Audited.
- The public `/v1` API (`ping`, projects), for API keys only.
- A sliding-window rate limiter in Lua for `/v1`, login and the dashboard, with a 100 ms limit on every
  wait for Redis.
- Usage counts per minute in Redis, flushed to Postgres every 15 seconds; `GET /usage` and
  `GET /usage/live`.
- A logger that masks keys, tokens and cookies.

How each part works is in `docs/architecture.md`.

### Commits

1. P3: tests on any test database, reached by address
2. P3: keep secrets out of the logs
3. P3: API keys: create, list, rotate and revoke
4. P3: bounded Redis calls and an orderly shutdown
5. P3: public /v1 API with API key authentication
6. P3: sliding-window rate limiter in Lua
7. P3: rate limits for /v1, login and the dashboard
8. P3: usage metering and the flush to Postgres
9. P3: usage history and live usage
10. P3: key, limiter and metering docs
11. P3: progress log

### VERIFY, from a fresh volume

| Step | Result |
| --- | --- |
| 1. Lint, typecheck, build | Pass, without the Turborepo cache |
| 2. Key tests | Pass |
| 3. Isolation with keys | Pass |
| 4. Limiter (a to h) | Pass; 4a ran 10 times with 20 x 200 and 30 x 429 each time |
| 5. Metering | Pass: 20 allowed and 7 blocked, the same after a second flush |
| 6. `docs/architecture.md` | Updated |
| Live: 30 parallel `GET /v1/ping` on FREE | 20 x 200, 10 x 429 |

226 API tests and 79 shared tests passed. Commits 1 to 10 were also each installed, linted, typechecked,
built and tested in a clean clone.

### Decisions where the prompt was open

- A project records either the user or the API key that created it (migration `0003`). Project changes
  are not audited for anyone, so requests with a key write no audit entries.
- A rotated key keeps its name, scopes and expiry. The grace period is at most 7 days.
- `projects:write` does not include reading. All keys of a tenant share one limit.
- The login limit counts successful attempts too.
- The time in `X-RateLimit-Reset` is Unix seconds.
- "Allowed" usage includes requests that end in 403 or 404.

### Fixed in earlier work

- The database pool closed before the requests in progress were finished, so a shutdown could fail them.
- Tests reached Postgres and Redis by the name `localhost`, whose lookup sometimes takes 5 seconds on
  this Mac. They now use `127.0.0.1`.

### Known and deferred

- **The exact-count tests can fail on a busy machine.** If Redis takes over 100 ms, the limiter lets
  requests through, as specified, and the count is no longer 20. In Docker on this Mac that happened to 2
  of 1,672 bursts of 50 commands. `v1-limit.test.ts` failed this way in full runs while Prompt 3 was
  built. `pnpm test` no longer runs the shared and API tests at the same time, which makes it rarer. A
  failure of the `skipped` check in that file has this cause.
- `trust proxy` is not set. Behind the Next.js proxy every login would come from the proxy's address, so
  the login limit would be per email only. Settle this with the `/api/*` forwarding.
- Usage counts are lost while Redis is down.
- Unknown `/v1` paths and malformed JSON fail before authentication: no rate limit headers, not counted.
- Revoked and expired keys are never deleted.

## Prompt 4: dashboard and playground (done, 30 Dec 2026)

### Built

- `/api/*` on the web app, forwarded to the API, and a session refresh that never runs twice at once.
- Sign-in with a demo account, sign-up, and the invitation page.
- App shell with a workspace switcher; projects, members and invitations, API keys, usage with a chart, and
  the audit log. What a role cannot do is not shown.
- The rate limit playground: burst or paced, live counters, quota, log and countdown, and waiting for
  Retry-After.
- Browser tests (`pnpm test:e2e`) and pictures of every page (`pnpm screenshots`, in `docs/screenshots`).

How each part works is in `docs/architecture.md`.

### Commits

1. P4: invitation links in the answers to create and resend
2. P4: forward /api/* to the API, and a browser test setup
3. P4: sign-in, sign-up and session refresh
4. P4: app shell, workspace switcher and projects
5. P4: members and invitations page
6. P4: invitation page
7. P4: API keys page
8. P4: usage page with a chart
9. P4: audit log page
10. P4: rate limit playground
11. P4: screenshots of every page
12. P4: dashboard and playground docs
13. P4: progress log

### VERIFY, from a fresh volume

| Step | Result |
| --- | --- |
| 1. Lint, typecheck, build | Pass, without the Turborepo cache |
| 2a. Acme, then Globex | Pass: the projects change |
| 2b. New API key | Pass: shown in full once, then only the prefix |
| 2c. Burst of 30 on FREE | Pass: 20 successes and 10 blocked, with the real limit |
| 2d. A member | Pass: no invite form, no button to create a key |
| 2e. Invitation through Mailpit | Pass |
| 3. Screenshots | 12 pictures of 10 pages in `docs/screenshots`, each looked at |

51 browser tests, 227 API tests, 65 web tests and 79 shared tests passed. Commits 1 to 12 were also each
installed, linted, typechecked, built and tested in a clean clone, with the browser tests from commit 2 on. After
that only pictures in commit 11 were replaced, by those of the final run.

### Decisions where the prompt was open

- The API's answers to creating and resending an invitation now have a `link`. The API stores only a hash of the
  token, so "copy link" works until the members page is left; after that, resend makes a new link.
- The proxy only checks that there is a session cookie. The refresh runs in the browser, because the refresh
  cookie is not sent to pages.
- The browser tests use `tenantforge_test` and Redis database 1, seeded anew for each run, so development data and
  its login limits are left alone. The limits are the real ones.
- Taking screenshots is not part of `pnpm test:e2e`, because it changes committed files.
- The chart is plain HTML and CSS, without a chart library.
- The playground is open to every role; a member needs a key from an owner or admin.

### Known and deferred

- **The login limit is per email only through the dashboard**, since the API sees the web server's address. Anyone
  can block an email for up to 15 minutes. `trust proxy` and the forwarded address are left to Prompt 5; see
  "Overview" in `docs/architecture.md`.
- `next build` writes `API_INTERNAL_URL` into the build.
- The refresh lock needs https or localhost. A tab closed during its refresh can still cause a sign-out.
- There is no page to rename or leave a workspace; the API can do both. There is only a light theme.
- If an invitation email cannot be sent, the answer is an error without a link. Resend makes one.
- An existing `.env` needs `REFRESH_COOKIE_PATH=/api/auth` and `API_INTERNAL_URL`, as in `.env.example`.

## Prompt 5: isolation tests, CI and case-study README (done, 31 Dec 2026)

### Built

- `docs/route-matrix.md` with four answers for each of the 38 routes, compared with the running API by a test. A
  lint rule and a test stop a handler from taking a tenant id from the client.
- `test/isolation` and `test/concurrency`. The race tests of earlier prompts moved there, run 10 times or more, and
  are made to overlap.
- The login limit counts the visitor's address behind the web app too, once it is configured.
- Dockerfiles, `.env.example` files for production, and `docs/deploy.md`. CI in `.github/workflows/ci.yml`.
- `pnpm db:explain` for query plans, `pnpm bootstrap` for the first run, the README and `docs/loom-script.md`.

### Commits

1. P5: route matrix, and a check against tenant ids from the client
2. P5: isolation suite over every tenant table and route
3. P5: health stays 200 while only Redis is down
4. P5: concurrency suite with races that really overlap
5. P5: login limit by the visitor's address, also behind the web app
6. P5: images, production settings and deploy steps
7. P5: query plans of /v1 with 100,000 projects
8. P5: CI with lint, build, tests and browser tests
9. P5: README as a case study, one-command setup and walkthrough script
10. P5: progress log

### VERIFY, from a fresh volume

| Step | Result |
| --- | --- |
| 1. Fresh volumes, migrate, seed, all tests | Pass, see below |
| 2. Lint, typecheck, build | Pass, without the Turborepo cache |
| 3. Both Mermaid diagrams | Pass: drawn with mermaid-cli, and looked at |
| 4. CI workflow | Pass: actionlint 1.7.7 |

| Suite | Tests | Result |
| --- | --- | --- |
| API, of which 75 isolation and 130 concurrency | 441 | Pass |
| Web app, without a browser | 85 | Pass |
| Shared package | 79 | Pass |
| Browser | 53 | Pass |

Commits 1 to 9 were also each installed, linted, typechecked, built and tested in a clean clone, browser tests
included. The race tests and the isolation suite were seen to fail with the protection taken out; the README lists
how. The quick start was run in a fresh clone.

### Decisions where the prompt was open

- **`/health` answers 200 with `"status": "degraded"` when only Redis is down.** It was 503. A host that uses it as a
  health check would have taken the API out of service, although `/v1` is meant to go on without Redis. Postgres
  down is still 503.
- **The visitor's address goes from the web app to the API with a shared secret**, not through `trust proxy` alone.
  The API is public as well, for `/v1`, so a client could otherwise add an `X-Forwarded-For` entry and pass for the web
  app. Nothing is trusted until it is configured.
- **`REDIS_DEADLINE_MS`** gives the tests that count exactly more than 100 ms for Redis, because a request that is let
  through is not counted. Production refuses it, and the 100 ms have tests of their own.
- The migration script moved to `src/db/migrate.ts`, so that the API's image can run it.
- `API_INTERNAL_URL` stays fixed at build time. Forwarding from `src/proxy.ts` instead would have made it a runtime
  setting, but Next.js then sends the API's address to the browser in a header.
- CI has no job that builds the images. No new packages were added.

### Known and deferred

- CI has not run on GitHub yet: actionlint accepts it, and the step that creates the roles was tried in a container.
- Nothing was deployed. The images were tested locally, on arm64, with TLS to Postgres and Redis too.
- Not covered: email verification, password reset, a limit on signup, pages for lists other than the audit log, a
  route to delete a workspace. The README has the full list.
- The list of projects reads all rows of the tenant and does not use the index on (`tenant_id`, `created_at`). That
  index is for a list with pages.
- The login page shows "Use demo account" in production too, where that account does not exist.
