# TenantForge: Claude Code build prompts

30 Dec 2026 · @Muneeb

Five prompts build TenantForge in order. Each one ends with checks that Claude Code must pass before you move to the next.

## How to use

1. Create an empty repo, start Docker, open Claude Code in the repo and paste Prompt 1.
2. Start a fresh Claude Code session for each prompt. Prompts 2 to 5 tell it to read `CLAUDE.md` and `docs/architecture.md`, which Prompt 1 creates.
3. Move on only when the final report shows every verification step passing. If one fails, reply: “Fix the failing step and rerun the full verification.”
4. Each prompt ends with a commit, so a bad milestone can be rolled back.
5. Read the diff after each milestone, the migration SQL after Prompt 1 most of all. That file is where the RLS policies live.

## Locked decisions

| Area | Decision |
| --- | --- |
| ORM | Drizzle, with RLS policies declared in the schema file |
| Tenant isolation | Postgres RLS plus app-level scoping. The API connects as `tf_app`, a role that owns no tables and cannot bypass RLS |
| FORCE ROW LEVEL SECURITY | Not used. Two lookup functions run as the table owner and must read rows before a tenant is known |
| Dashboard sessions | httpOnly cookies. The browser calls `/api/*` and Next.js forwards to the API |
| Roles | Looked up from `memberships` on every request, never stored in the token |
| Invites | Tokenized email flow, Mailpit locally |
| API keys | `tf_live_` plus 32 random bytes; only the SHA-256 hash is stored |
| Rate limiter | Sliding-window log in one Lua script. FREE 20/min, PRO 100/min, on `/v1/*` |
| Redis down | `/v1` lets requests through and logs it; login rejects |
| Usage metering | Per-minute counters in Redis, flushed to Postgres every 15 seconds |

## Prompt 1: Monorepo, Docker, schema and RLS

Builds the repo skeleton, the full database schema with its policies, and the tests that prove RLS works.

```text
You are setting up a new repository called TenantForge: a multi-tenant B2B SaaS core (NestJS API, Next.js dashboard, PostgreSQL with Row-Level Security, Redis). This is milestone 1 of 5. Build only what is listed here.

STACK
- pnpm workspaces + Turborepo, TypeScript strict everywhere, Node LTS.
- apps/api: NestJS. apps/web: Next.js App Router with Tailwind and shadcn/ui (scaffold only, one placeholder page). packages/shared: zod schemas, the role/permission matrix, plan limits (FREE 20 req/min, PRO 100 req/min), shared types.
- Drizzle ORM + drizzle-kit for schema and migrations. Jest + Supertest for API tests.
- docker-compose.yml: postgres (latest stable major), redis, mailpit. Healthchecks on all three.

DATABASE ROLES
- A Postgres init script creates two login roles and two databases (tenantforge, tenantforge_test).
- tf_migrator owns all tables and runs migrations and seeds.
- tf_app is what the API and the tests connect as. It owns nothing, has no BYPASSRLS, and gets only SELECT/INSERT/UPDATE/DELETE through grants. Use default privileges so future tables are covered.
- Two env vars: DATABASE_URL (tf_app) and MIGRATION_DATABASE_URL (tf_migrator). Provide .env.example.

SCHEMA (UUID primary keys, timestamptz, citext for emails and slugs)
Global tables, no RLS:
- users: id, email (unique), password_hash, name, created_at
- refresh_tokens: id, user_id, family_id, token_hash (unique), expires_at, revoked_at, created_at. Indexes on user_id and family_id.
Tenant tables, RLS on every one:
- tenants: id, name, slug (unique), plan (FREE | PRO, default FREE), created_at
- memberships: tenant_id, user_id, role (OWNER | ADMIN | MEMBER), created_at. Primary key (tenant_id, user_id). Index on user_id.
- invitations: id, tenant_id, email, role, token_hash (unique), invited_by, expires_at, accepted_at, revoked_at, created_at. Partial unique index on (tenant_id, email) where accepted_at and revoked_at are both null. Index (tenant_id, created_at desc).
- api_keys: id, tenant_id, name, key_prefix, key_hash (unique), scopes text[], created_by, expires_at, revoked_at, last_used_at, rotated_from, created_at. Unique (tenant_id, id). Index (tenant_id, created_at desc).
- projects: id, tenant_id, name, created_by, created_at, updated_at. Unique (tenant_id, id). Index (tenant_id, created_at desc).
- usage_rollups: tenant_id, api_key_id (nullable), bucket_start, allowed, blocked. Unique (tenant_id, bucket_start, api_key_id) NULLS NOT DISTINCT. Composite foreign key (tenant_id, api_key_id) -> api_keys (tenant_id, id).
- audit_log: id, tenant_id, actor_user_id, action, target_id, metadata jsonb, created_at. Index (tenant_id, created_at desc).

ROW-LEVEL SECURITY
- Declare policies in the Drizzle schema with pgTable.withRLS and pgPolicy, applied to the tf_app role (declare it with pgRole('tf_app').existing()). Read the Drizzle RLS docs for the installed version before writing them.
- Standard policy on every tenant table, for both USING and WITH CHECK: tenant_id = current_setting('app.tenant_id', true)::uuid. With no setting this is NULL, so no rows match.
- memberships: add a SELECT policy for user_id = current_setting('app.user_id', true)::uuid. This serves the "my workspaces" list.
- tenants: SELECT where id is the current tenant, or the current app.user_id has a membership in it. INSERT/UPDATE/DELETE only where id is the current tenant.
- Do NOT use FORCE ROW LEVEL SECURITY. The lookup functions below run as the table owner and must see rows before a tenant is known. Safety comes from tf_app not being the owner, and a test proves it.
- Anything Drizzle cannot express goes in a hand-written SQL migration: the grants, and two SECURITY DEFINER functions owned by tf_migrator, with a pinned search_path and EXECUTE granted only to tf_app:
  - auth_find_api_key(hash) returns id, tenant_id, scopes, expires_at, revoked_at and the tenant's plan
  - auth_find_invitation(hash) returns id, tenant_id, tenant name, email, role, expires_at, accepted_at, revoked_at

DB ACCESS LAYER (apps/api/src/db)
- DbService.withTenant(tenantId, userId, fn): opens a transaction, runs select set_config('app.tenant_id', $1, true) and the same for app.user_id, then runs fn with the transaction. The third argument (true) makes the setting transaction-local. Never use a session-level SET.
- DbService.withUser(userId, fn): same, with only app.user_id set.
- A separate accessor for the global tables (users, refresh_tokens) and the two lookup functions.
- Feature code must not import the raw Drizzle client. Enforce this with an ESLint no-restricted-imports rule.

ALSO
- GET /health returns 200 with database and Redis status.
- Seed script (runs as tf_migrator): tenants Acme (PRO) and Globex (FREE). Users owner@acme.test, admin@acme.test, member@acme.test and owner@globex.test. owner@acme.test is also a MEMBER of Globex. Three projects per tenant. Passwords hashed with argon2id.
- Root scripts: dev, build, lint, typecheck, test, db:generate, db:migrate, db:seed.
- CLAUDE.md at the root: stack, commands, folder layout and the non-negotiable rules (the tenant id never comes from client input; all tenant data goes through withTenant; another tenant's id returns 404; tests run as tf_app against real Postgres and Redis).
- docs/architecture.md: schema, policies and the role setup.

RULES
- Use current stable versions. When an API differs from what you expect, check the official docs instead of guessing.
- Do not weaken, skip or delete a test to make it pass. Fix the code.

VERIFY (run each step and paste its result in your final report)
1. docker compose up -d, and all three services report healthy.
2. pnpm install && pnpm db:migrate && pnpm db:seed against a fresh volume.
3. pnpm lint && pnpm typecheck && pnpm build all pass.
4. An integration test file, connecting as tf_app, proves:
   a. With no tenant set, selecting from projects returns 0 rows.
   b. Inside withTenant(Acme), a select with no WHERE returns only Acme rows.
   c. Inside withTenant(Acme), inserting a project with Globex's tenant_id fails.
   d. Inside withTenant(Acme), updating or deleting a Globex project affects 0 rows.
   e. After a withTenant transaction ends, a new query on the same pooled connection sees 0 rows (pool size 1 for this test).
   f. tf_app owns no table and has rolbypassrls = false.
   g. tenants and every table with a tenant_id column have RLS enabled and at least one policy. Query the Postgres catalogs, so a future table without a policy fails this test.
5. curl the /health endpoint and show the 200 response.
6. Commit as "milestone 1: monorepo, schema, RLS".

Finish with a report: what was built, the result of each verification step, and anything deferred.
```

## Prompt 2: Auth, RBAC guards and invites

Adds login, workspace switching, role checks, member management, email invites and the demo Projects resource.

```text
You are continuing TenantForge. Read CLAUDE.md and docs/architecture.md first, then skim apps/api/src/db. This is milestone 2 of 5: authentication, tenant context, roles, members, invites and the demo Projects resource. Dashboard routes only. API keys and rate limiting come in milestone 3; leave a clear extension point in the auth guard for them.

AUTH
- POST /auth/signup, /auth/login, /auth/logout, /auth/refresh, /auth/switch-tenant. GET /auth/me returns the user, memberships, active tenant and role.
- Passwords: argon2id. Login returns the same error for an unknown email and a wrong password.
- Access token: JWT, 15 minutes, payload has only sub and active_tenant_id. Never put the role in the token.
- Refresh token: 32 random bytes, stored as a SHA-256 hash, valid 7 days, rotated on every use. If a revoked refresh token is presented, revoke its whole family.
- Both tokens travel as httpOnly cookies, SameSite=Lax, Secure in production. The refresh cookie is scoped to the /auth path.
- CSRF: for cookie-authenticated POST/PUT/PATCH/DELETE, reject requests whose Origin header is not in an env allowlist.
- switch-tenant checks the membership, then issues a new access token with the new active_tenant_id.

REQUEST CONTEXT AND GUARDS
- A global AuthGuard (opt out with @Public()) verifies the JWT, loads the membership for (active_tenant_id, user) from the database on every request, and stores { kind: 'user', userId, tenantId, role } in AsyncLocalStorage (nestjs-cls). No membership means 403.
- Services get tenant-scoped database access from that context through DbService.withTenant. No controller or service reads a tenant id from the body, query string or URL.
- A @RequirePermission() decorator and guard, driven by one permission matrix in packages/shared:
  - OWNER: everything, including deleting the tenant and managing owners
  - ADMIN: manage members and invites (not owners), manage API keys, full projects access
  - MEMBER: read members, full projects access
- One error shape everywhere: { error: { code, message } }.

TENANTS AND MEMBERS
- Create workspace: generate the id in the app, open withTenant(newId, userId), insert the tenant and the creator's OWNER membership in that transaction.
- List my workspaces (uses withUser). Rename workspace (OWNER, ADMIN).
- Members: list, change role, remove, leave.
- Rules, enforced in the service and tested:
  - The last OWNER cannot be removed, demoted or leave. Lock the tenant's OWNER membership rows (SELECT ... FOR UPDATE) before checking, so two parallel requests cannot both pass.
  - An ADMIN cannot change or remove an OWNER and cannot grant OWNER.
  - Nobody changes their own role.

INVITATIONS (tokenized email flow)
- Create: OWNER or ADMIN; only an OWNER can invite as OWNER. The token is 32 random bytes, only its SHA-256 hash is stored, and it expires in 7 days. One pending invite per (tenant, email).
- Email goes out through a Mailer interface. Implement an SMTP mailer pointed at Mailpit. The link is {WEB_URL}/invite/{token}.
- List pending, revoke, resend. Resend issues a new token and invalidates the old one.
- GET /invitations/preview?token= is public and returns the tenant name, role and a masked email, using auth_find_invitation.
- POST /invitations/accept requires a logged-in user whose email matches the invite (case-insensitive). Marking it accepted and creating the membership happen in one transaction. A second accept, an expired token or a revoked token returns 410.

PROJECTS (demo resource)
- CRUD under /projects for the dashboard. A project id from another tenant returns 404, never 403.

AUDIT LOG
- Write an entry for: role change, member removed, invite created, invite accepted, invite revoked, workspace renamed. GET /audit-log for OWNER and ADMIN.

RULES
- Use current stable versions. When an API differs from what you expect, check the official docs instead of guessing.
- Do not weaken, skip or delete a test to make it pass. Fix the code.

VERIFY (real Postgres and Redis from docker compose, connecting as tf_app; paste each result in your final report)
1. pnpm lint && pnpm typecheck && pnpm build pass.
2. Unit tests cover every cell of the permission matrix.
3. End-to-end tests (Supertest) prove:
   a. signup -> login -> /auth/me works, and both cookies are httpOnly.
   b. Refresh rotates the token. Reusing the old refresh token returns 401, and the newer token stops working too.
   c. switch-tenant to a tenant the user is not in is refused.
   d. A MEMBER gets 403 on invite, role change and remove.
   e. A member removed mid-session gets 403 on the next request, even with a still-valid access token.
   f. A demoted ADMIN loses admin actions on the next request.
   g. In a tenant with two OWNERs, two parallel requests that each demote the other leave exactly one OWNER. Run it 20 times.
   h. Invite: wrong account email -> 403; reused, expired and revoked tokens -> 410; two parallel accepts create one membership.
   i. An Acme user with Acme as the active tenant calling GET, PATCH and DELETE on a Globex project id gets 404, and the Globex row is unchanged.
   j. A POST with a foreign Origin header is rejected.
4. Send one invite locally and confirm it appears in Mailpit's API.
5. Update docs/architecture.md with the auth flow, then commit as "milestone 2: auth, RBAC, invites".

Finish with a report: what was built, the result of each verification step, and anything deferred.
```

## Prompt 3: API keys, rate limiter and metering

Adds hashed API keys, the public `/v1` API, the Lua sliding-window limiter and usage metering.

```text
You are continuing TenantForge. Read CLAUDE.md and docs/architecture.md first. This is milestone 3 of 5: scoped API keys, the public /v1 API, a Redis sliding-window rate limiter written in Lua, and usage metering.

API KEYS (dashboard routes, OWNER and ADMIN only)
- Create: name, scopes (any of projects:read, projects:write), optional expiry. The key is "tf_live_" followed by 32 random bytes from crypto.randomBytes, base62 encoded. Store only the SHA-256 hex hash and the first 12 characters (key_prefix). Return the full key once, in the create response only.
- List: prefix, name, scopes, created, last used, status. Never the hash.
- Revoke: sets revoked_at. The next request with that key fails.
- Rotate: one transaction creates a new key (rotated_from set) and revokes the old one. Accept an optional grace period in seconds that sets the old key's expires_at instead.
- Audit log entries for create, rotate and revoke.
- Redact the Authorization and Cookie headers in all logs.

AUTH GUARD, API KEY PATH
- Authorization: Bearer tf_live_... -> hash it -> auth_find_api_key(hash). Missing, revoked or expired -> 401. Otherwise the context is { kind: 'api_key', tenantId, apiKeyId, scopes, plan }. The tenant always comes from the key row.
- /v1/* accepts API keys only. Dashboard routes accept the session cookie only.
- A @RequireScope() guard for /v1 routes. A missing scope is 403.
- last_used_at is written at most once a minute per key (gate it with a Redis SET NX EX 60).

PUBLIC API
- GET /v1/ping, and /v1/projects (list, create, get, update, delete) reusing the projects service.

RATE LIMITER (apps/api/src/redis/lua/sliding-window.lua)
- Sliding-window log in a sorted set. KEYS[1] = rl:{<tenantId>}. ARGV = limit, window in ms, a unique request id.
- One script does all of this atomically:
  1. Read the time from Redis TIME, not from the app server.
  2. Remove entries older than now - window.
  3. Count the remaining entries.
  4. If count < limit: add this request (score = now, member = request id), set the key's expiry to the window, return allowed, remaining and reset time.
  5. Otherwise: return blocked, 0 remaining, and the ms until the oldest entry leaves the window. Do not add an entry.
- Register it with ioredis defineCommand so it runs by SHA.
- RateLimitGuard runs after auth on /v1/*. The limit comes from the tenant's plan in packages/shared (FREE 20, PRO 100, per 60 s). Limits and window can be overridden by env so tests can use a 2 s window.
- Every /v1 response carries X-RateLimit-Limit, X-RateLimit-Remaining and X-RateLimit-Reset. A blocked request returns 429 with Retry-After in whole seconds (rounded up) and error code rate_limited.
- If Redis errors or takes longer than 100 ms: let the request through, log a warning and increment a rate_limit_skipped counter exposed on /health.
- Reuse the same script for two more limiters:
  - Login: 5 attempts per 15 minutes per (IP, email). This one rejects with 503 when Redis is unavailable.
  - Dashboard: 300 requests per minute per user. Lets requests through on Redis failure.

USAGE METERING
- After each /v1 decision, increment a Redis hash for the current minute: key usage:<minute>, field <tenantId>|<apiKeyId>|allowed or <tenantId>|<apiKeyId>|blocked. Do not await it on the request path. Track bucket names in a Redis set; never use KEYS. Give buckets a 24 h expiry as a safety net.
- A flush job every 15 s takes buckets at least 2 minutes old and, per tenant inside withTenant, upserts the absolute totals into usage_rollups (ON CONFLICT ... DO UPDATE SET allowed = EXCLUDED.allowed, blocked = EXCLUDED.blocked), then deletes the bucket. Writing totals, not increments, makes a repeated flush harmless. The flush function takes "now" as a parameter so tests can drive it.
- GET /usage?range=1h|24h merges Postgres rollups with the live Redis minutes. GET /usage/live returns the current window count for the tenant without adding to it.

RULES
- Use current stable versions. When an API differs from what you expect, check the official docs instead of guessing.
- Do not weaken, skip or delete a test to make it pass. Fix the code.

VERIFY (real Postgres and Redis, as tf_app; paste each result in your final report)
1. pnpm lint && pnpm typecheck && pnpm build pass.
2. Key tests: the full key appears only in the create response; the database holds only the hash; a valid key gets 200 on /v1/projects; revoked, expired and rotated-out keys get 401 on the next request; a key without projects:write gets 403 on POST; an API key on a dashboard route and a session cookie on /v1 are both rejected.
3. Isolation with keys: Acme's key never lists Globex projects, and a Globex project id returns 404 for GET, PATCH and DELETE.
4. Limiter tests:
   a. 50 parallel requests on the FREE tenant return exactly 20 x 200 and 30 x 429. Run it 10 times.
   b. 120 parallel requests on the PRO tenant return exactly 100 x 200.
   c. X-RateLimit-Remaining counts down to 0. Retry-After is a positive whole number no larger than the window.
   d. With a 2 s test window, requests succeed again once the window has passed.
   e. Hammering while blocked does not delay recovery.
   f. Exhausting Acme's limit does not affect Globex.
   g. Calling the script directly many times in the same millisecond counts every call.
   h. With the limiter pointed at an unreachable Redis, /v1 still returns 200 and the skipped counter rises; login returns 503.
5. Metering test: make N allowed and M blocked calls, run the flush for that minute, and usage_rollups holds exactly N and M. Run the flush again and the numbers do not change.
6. Update docs/architecture.md (key lifecycle, limiter, metering), then commit as "milestone 3: API keys, rate limiter, metering".

Finish with a report: what was built, the result of each verification step, and anything deferred.
```

## Prompt 4: Next.js workspace and playground

Builds the dashboard on top of the finished API, including the rate-limit playground.

```text
You are continuing TenantForge. Read CLAUDE.md and docs/architecture.md first. This is milestone 4 of 5: the Next.js dashboard and the rate-limit playground. The API is finished; do not change its behaviour. If you find an API bug, fix it with a test and say so in the report.

SETUP
- apps/web: Next.js App Router, Tailwind, shadcn/ui, TypeScript strict. Forms use the zod schemas from packages/shared.
- The browser only ever calls /api/*. A Next.js rewrite forwards /api/* to the NestJS API (API_INTERNAL_URL), so cookies stay same-origin. Server components fetch from the API by forwarding the incoming cookies.
- Unauthenticated users are redirected to /login. Use the request-interception file convention of the installed Next.js version. On a 401, try /auth/refresh once, then redirect.
- The UI hides or disables what the current role cannot do, using the permission matrix from packages/shared. The server still enforces everything.

PAGES
- /login and /signup. /login has a "Use demo account" button that fills the seeded owner@acme.test credentials.
- /invite/[token]: shows the workspace, role and masked email from the preview endpoint, with an accept button. It sends the user to login or signup first if needed and returns them here.
- App shell: sidebar navigation, plan badge, user menu with logout, and a workspace switcher. The switcher lists my workspaces with my role, switches through /auth/switch-tenant, refreshes all data, and has a "Create workspace" dialog.
- /projects: list, create, rename, delete.
- /members: table of members with role; role dropdown and remove where allowed; invite form (email + role); pending invites with revoke, resend and copy link.
- /api-keys: table (name, prefix, scopes, last used, status); a create dialog that shows the full key once with a copy button and a clear "you will not see this again" warning; rotate; revoke with confirmation.
- /usage: allowed vs blocked requests per minute for the last hour as a stacked bar chart, plus totals for 24 h.
- /audit-log: simple table, OWNER and ADMIN only.
- Every page has loading, empty and error states. Actions show a toast.

PLAYGROUND (/playground)
- Inputs: an API key (kept in component state only, never stored anywhere), number of requests (1-200), and mode: burst (all at once) or paced (N per second). Start and Stop buttons.
- It calls /api/v1/ping with the key in the Authorization header.
- Live display while running:
  - counters for 200 and 429 responses
  - a quota bar driven by X-RateLimit-Remaining over X-RateLimit-Limit
  - a scrolling log: time, status, remaining, Retry-After
  - a countdown to the Retry-After moment when blocked
  - a toggle "wait and retry after Retry-After" that shows well-behaved client handling
- Show the tenant's plan and limit above the controls, and a one-paragraph explanation of the sliding window.

RULES
- Use current stable versions. When an API differs from what you expect, check the official docs instead of guessing.
- Do not weaken, skip or delete a test to make it pass. Fix the code.

VERIFY (paste each result in your final report)
1. pnpm lint && pnpm typecheck && pnpm build pass for the whole repo.
2. Playwright tests against the running stack (docker compose + API + web, freshly seeded):
   a. Log in as owner@acme.test, land in Acme, switch to Globex, and the projects list changes.
   b. In Acme, create an API key, confirm the full key is shown once, close the dialog, and confirm only the prefix is visible.
   c. Log in as owner@globex.test (FREE plan), create a key, run the playground in burst mode with 30 requests, and the UI shows 20 successes and 10 blocked.
   d. Log in as member@acme.test; the invite form and the API key create button are not available.
   e. Invite a new email, read the link from Mailpit's API, sign up with it, accept, and see the workspace.
3. Have Playwright save a screenshot of each page to docs/screenshots/ for the README.
4. Commit as "milestone 4: dashboard and playground".

Finish with a report: what was built, the result of each verification step, and anything deferred.
```

## Prompt 5: Isolation tests, CI and case-study README

Hardens the test suite, adds CI and deploy files, and writes the README and Loom script from what the code really does.

```text
You are finishing TenantForge. Read CLAUDE.md, docs/architecture.md and the existing tests first. This is milestone 5 of 5: a hardened isolation and concurrency test suite, CI, deploy readiness, and the case-study README. Fix any gap you find in the code, with a test.

SECURITY PASS
- List every API route and write docs/route-matrix.md: route, auth type (session, API key, public), required permission or scope, and how the tenant is determined. Any route without all four answers is a bug to fix.
- Confirm no handler reads a tenant id from the body, query or URL. Add a lint rule or a test that would catch it.

ISOLATION SUITE (apps/api/test/isolation)
- Table-driven: for every tenant-owned resource (projects, members, invitations, API keys, usage, audit log) and every verb, Acme credentials against Globex ids. Run each case with a session cookie and, where the route exists under /v1, with an API key. Expect 404 for single resources, and list endpoints that never contain a Globex row. After each write attempt, assert the Globex row is unchanged.
- "Forgotten WHERE" test: inside withTenant(Acme), run a select and an update with no tenant filter at all. Only Acme rows are returned or changed.
- The catalog test from milestone 1 still passes: every tenant table has RLS and a policy, and tf_app owns nothing and cannot bypass RLS.

CONCURRENCY SUITE (apps/api/test/concurrency)
- Rate limiter under parallel load (exact counts), last-owner race, double invite accept, refresh-token reuse, and parallel rotation of the same key (exactly one new active key, old key dead). Each race test runs at least 10 times.

CI AND DEPLOY READINESS
- .github/workflows/ci.yml: lint, typecheck, build, and the full test suite with Postgres and Redis service containers, running as tf_app.
- Multi-stage Dockerfiles for api and web. Complete .env.example files. Production settings: Secure cookies, Origin allowlist, trust proxy.
- docs/deploy.md: step by step for one web host and one API host with managed Postgres and Redis, including creating the two database roles. Do not deploy anything.

README.md (written as an engineering case study)
- What this is and what it proves, in five lines.
- Mermaid architecture diagram: browser -> Next.js -> NestJS guard chain -> Postgres (RLS) and Redis.
- Mermaid sequence diagram of one API-key request: hash lookup, tenant context, scope check, Lua limiter, query under RLS, usage increment.
- Data model summary with the indexes and why each exists.
- Security decisions and trade-offs, each as decision / alternative / why:
  - RLS plus app-level scoping; a non-owner app role instead of FORCE ROW LEVEL SECURITY
  - SHA-256 for API keys (high-entropy secrets) vs argon2id for passwords
  - role looked up per request instead of stored in the JWT
  - active tenant in the token, and its limit: two tabs cannot sit in different workspaces
  - sliding-window log vs the approximate two-counter method
  - letting requests through when Redis is down, except on login
  - usage numbers that lag by up to two minutes
- Index evidence: seed 100,000 projects across 50 tenants, run EXPLAIN ANALYZE for the API key lookup and the tenant project list, and paste the real plans and timings. Never invent numbers.
- What the tests prove, with the commands to run them and the real pass counts.
- Quick start (clone to running in under five commands), screenshots from docs/screenshots, and a short roadmap (billing, SSO, per-key limits, audit export).
- Every claim in the README must match the code. If the code does not do it, do not write it.

LOOM SCRIPT (docs/loom-script.md)
- A 2-minute walkthrough with timestamps, what to say and what is on screen:
  0:00 the problem in one sentence
  0:15 workspace switch and role-based UI
  0:40 create an API key
  1:00 playground hitting 429 and recovering
  1:25 the isolation and race tests passing in the terminal
  1:45 the architecture diagram and one trade-off
  1:55 close

RULES
- Use current stable versions. When an API differs from what you expect, check the official docs instead of guessing.
- Do not weaken, skip or delete a test to make it pass. Fix the code.

VERIFY (paste each result in your final report)
1. docker compose down -v && docker compose up -d, then migrate, seed and run the full test suite from clean. Everything passes.
2. pnpm lint && pnpm typecheck && pnpm build pass.
3. Both Mermaid diagrams parse (use mermaid-cli if available, otherwise check the syntax carefully).
4. The CI workflow file is valid (actionlint if available).
5. Report a table: suite, number of tests, result. Then commit as "milestone 5: isolation suite, CI, README".

Finish with a report: what was built, the result of each verification step, and anything deferred.
```

## After the build

- [ ] Break RLS on purpose. Connect with `psql` as `tf_app` and select from `projects` with and without `set_config('app.tenant_id', ...)`.
- [ ] On a throwaway branch, drop one policy and see which tests fail.
- [ ] Deploy the live demo in one more short Claude Code session that follows `docs/deploy.md`.
- [ ] Record the Loom from `docs/loom-script.md` and pin the repo on GitHub.

Reading for interviews: the PostgreSQL docs chapter “Row Security Policies”, [Drizzle’s RLS page](https://orm.drizzle.team/docs/rls), and the Redis docs on Lua scripting.
