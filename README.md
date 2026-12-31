# TenantForge

A multi-tenant B2B SaaS core: workspaces, roles, invitations, API keys, rate limits, usage and an audit log.
NestJS, Next.js, Postgres with Row-Level Security (RLS), and Redis.

What it shows:

1. **One tenant cannot reach another's data**, even when a query forgets its `WHERE`: Postgres enforces the boundary too.
2. **Rate limits are exact under parallel load**: of 50 requests at once on a limit of 20, exactly 20 pass.
3. **Races end right**: a workspace keeps an owner, an invitation works once, a rotated key has one successor.
4. **A Redis outage does not stop the API.** Only new logins are refused.
5. **The evidence is in the repository**: tests, query plans, and the commands to repeat both.

![The rate limit playground: 20 requests allowed, 10 blocked](docs/screenshots/playground.png)

## Quick start

Needs Node 24, pnpm 12 and Docker, with ports 3100, 4100, 5460, 6400, 1025 and 8025 free.

```sh
git clone https://github.com/MuneebNazir/tenantforge.git
cd tenantforge
pnpm bootstrap   # .env, packages, Postgres, Redis and Mailpit, migrations, demo data
pnpm dev
```

Open http://localhost:3100 and use one of the demo accounts on the login page. Emails arrive in Mailpit at
http://localhost:8025. The API is at http://localhost:4100/health.

## Architecture

```mermaid
flowchart LR
  browser([Browser])
  program([Program with an API key])
  subgraph web [Next.js]
    pages[Pages]
    forward["/api/* forwarding"]
  end
  subgraph api [NestJS API]
    direction TB
    origin[OriginGuard<br/>CSRF] --> auth[AuthGuard<br/>session or API key]
    auth --> limit[RateLimitGuard]
    limit --> permission[PermissionGuard<br/>role or scope]
    permission --> service[Service<br/>withTenant transaction]
  end
  postgres[(Postgres<br/>RLS, as tf_app)]
  redis[(Redis<br/>limits, usage counts)]
  browser -->|cookies| pages
  browser -->|cookies| forward
  pages --> origin
  forward --> origin
  program -->|"/v1, Bearer key"| origin
  auth -->|membership or key| postgres
  service --> postgres
  limit -->|Lua script| redis
  redis -->|usage, every 15 s| postgres
```

The browser only talks to the web app, so its session cookies are httpOnly and belong to one origin. The guards
run in this order on every request, and a route that does not declare who may call it is refused.
[docs/route-matrix.md](docs/route-matrix.md) lists all 38 routes with their auth, permission and source of the
tenant; a test compares it with the running API.

### One request with an API key

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant R as Redis
  participant P as Postgres
  C->>A: GET /v1/projects, Bearer tf_live_...
  A->>A: SHA-256 of the key
  A->>P: auth_find_api_key(hash)
  P-->>A: key id, tenant, scopes, plan
  Note over A: 401 if unknown, revoked or expired.<br/>The tenant now comes from the key's row.
  A->>R: sliding-window.lua for the tenant
  R-->>A: allowed or not, remaining, reset
  A-)R: usage count + 1 (not waited for)
  Note over A: 429 with Retry-After if over the limit
  A->>A: Scope check, 403 without projects:read
  A->>P: BEGIN, set_config('app.tenant_id', ..., true)
  A->>P: SELECT ... WHERE tenant_id = ...
  Note over P: RLS adds the same condition
  P-->>A: Rows of this tenant only
  A->>P: COMMIT
  A-->>C: 200 with X-RateLimit headers
```

The limiter runs before the scope check, so requests that are refused for their scope count too.

## Data model

| Table | Holds | Indexes, and what they are for |
| --- | --- | --- |
| `users` | Accounts | Unique `email`: login |
| `refresh_tokens` | Hashes of session tokens | Unique `token_hash`: refresh. `family_id`: end a session. `user_id`: the foreign key |
| `tenants` | Workspaces and their plan | Unique `slug` |
| `memberships` | Who is in which tenant, with a role | Primary key (`tenant_id`, `user_id`): the role lookup on every request. `user_id`: my workspaces |
| `invitations` | Hashes of invitation tokens | Unique `token_hash`: opening a link. Unique (`tenant_id`, `email`) where pending: one open invitation per person. (`tenant_id`, `created_at`): the list |
| `api_keys` | Hashes of keys, scopes, expiry | Unique `key_hash`: the lookup on every `/v1` request. Unique (`tenant_id`, `id`): target of the foreign keys below. (`tenant_id`, `created_at`): the list |
| `projects` | The example resource | Unique (`tenant_id`, `id`): one project, and today also the list. (`tenant_id`, `created_at`): newest first, page by page; see [Index evidence](#index-evidence) |
| `usage_rollups` | Requests per key and minute | Unique (`tenant_id`, `bucket_start`, `api_key_id`): the flush overwrites a row, and the chart reads a range |
| `audit_log` | Who did what | (`tenant_id`, `created_at`): newest first, page by page |

Every table with a `tenant_id`, and `tenants` itself, has RLS. `projects` and `usage_rollups` refer to API keys by
(`tenant_id`, `id`), so a row cannot point at another tenant's key.

## Security decisions

| Decision | Alternative | Why |
| --- | --- | --- |
| RLS **and** a tenant filter in the queries | One of the two | A forgotten filter returns nothing extra, and a mistake in a policy still meets the filter. With the filters of the project queries taken out, all isolation tests still passed; with RLS off on that table, only the tests that forget the filter on purpose, and the check that RLS is on, failed |
| The API connects as `tf_app`, which owns nothing | `FORCE ROW LEVEL SECURITY` | RLS does not apply to the owner of a table. Two lookups, of an API key and of an invitation, have to run before the tenant is known. They are functions that run as the owner and return at most one row for a hash. `FORCE` would block those too |
| SHA-256 for API keys | argon2id, as for passwords | A key is 32 random bytes and cannot be guessed, so a slow hash adds nothing but time on every request. People choose passwords, so those get argon2id |
| The role is read from the database on every request | The role in the token | A removed member or a changed role counts from the next request. It costs one lookup by primary key |
| The active workspace is in the token | In the URL or a header | A client never names a tenant, except to switch, where the id is looked up among the user's own memberships. The price: two tabs cannot be in different workspaces. When one switches, the others follow |
| A sliding-window log in one Lua script | Two counters and an estimate | Exact, also across several API servers, and it knows when the next place comes free. It costs one entry per allowed request, at most 100 per tenant with these plans |
| Without Redis, requests pass and are counted in `/health` | Refuse them | A limit is there to protect the API, so it should not take it down. Login is the exception: without its limit passwords could be guessed, so it answers 503 |
| Usage is counted in Redis and flushed to Postgres | A write to Postgres per request | One small Redis command per request, which nobody waits for. The table in Postgres is behind by two minutes and a few seconds, since a minute is flushed only once it can no longer change. The usage page adds the newest minutes from Redis, so it lags only when Redis is down |

More on each: [docs/architecture.md](docs/architecture.md).

## Index evidence

`pnpm db:explain` fills a database of its own with 50 tenants, 100,000 projects and 10,001 API keys, starts the
built API on it as `tf_app`, and calls it over HTTP. The plans are the ones Postgres reports for those requests
(`auto_explain`), with RLS and the tenant setting in place. Measured on an Apple M1 Pro with 16 GB, PostgreSQL 19.0
in Docker, with everything in memory. Ids and hashes are shortened; nothing else is changed.

**The API key lookup, 0.33 ms.** The first plan is the query inside `auth_find_api_key`, which a plain `EXPLAIN`
does not show. The second is the call itself.

```
duration: 0.041 ms
Hash Join  (cost=8.44..10.08 rows=1 width=93) (actual time=0.035..0.040 rows=1.00 loops=1)
  Hash Cond: (t.id = k.tenant_id)
  Buffers: shared hit=5
  ->  Seq Scan on tenants t  (cost=0.00..1.50 rows=50 width=20) (actual time=0.005..0.007 rows=50.00 loops=1)
        Buffers: shared hit=1
  ->  Hash  (cost=8.43..8.43 rows=1 width=89) (actual time=0.019..0.020 rows=1.00 loops=1)
        Buckets: 1024  Batches: 1  Memory Usage: 9kB
        Buffers: shared hit=4
        ->  Index Scan using api_keys_key_hash_unique on api_keys k  (cost=0.41..8.43 rows=1 width=89) (actual time=0.015..0.016 rows=1.00 loops=1)
              Index Cond: (key_hash = '89bf9a36...'::text)
              Index Searches: 1
              Buffers: shared hit=4

duration: 0.330 ms
Function Scan on auth_find_api_key  (cost=0.25..10.25 rows=1000 width=84) (actual time=0.323..0.326 rows=1.00 loops=1)
  Buffers: shared hit=9
```

The key is found through its unique index. `tenants` is read whole, because its 50 rows fit in one page.

**All 2,000 projects of one tenant, 3.2 ms.**

```
duration: 3.239 ms
Sort  (cost=1612.30..1617.28 rows=1993 width=92) (actual time=1.913..2.012 rows=2000.00 loops=1)
  Sort Key: created_at DESC, id DESC
  Sort Method: quicksort  Memory: 236kB
  Buffers: shared hit=1349
  ->  Result  (cost=79.88..1503.07 rows=1993 width=92) (actual time=0.307..1.584 rows=2000.00 loops=1)
        One-Time Filter: ((NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid = '0d545380-...'::uuid)
        Buffers: shared hit=1349
        ->  Bitmap Heap Scan on projects  (cost=79.88..1503.07 rows=1993 width=92) (actual time=0.304..1.322 rows=2000.00 loops=1)
              Recheck Cond: (tenant_id = '0d545380-...'::uuid)
              Heap Blocks: exact=1333
              Buffers: shared hit=1349
              ->  Bitmap Index Scan on projects_tenant_id_id_unique  (cost=0.00..79.37 rows=1993 width=0) (actual time=0.197..0.197 rows=2000.00 loops=1)
                    Index Cond: (tenant_id = '0d545380-...'::uuid)
                    Index Searches: 1
                    Buffers: shared hit=16
```

- **RLS costs next to nothing here.** The `One-Time Filter` is the policy. The query already has the same tenant in its
  `WHERE`, so Postgres checks the policy once and not for every row.
- **The index on (`tenant_id`, `created_at`) is not used.** The list has no pages, so all of the tenant's rows are
  needed, and any index that starts with `tenant_id` finds them. Postgres picked the unique one.
- **The gain is modest.** The rows were added one tenant at a time in turn, so they lie on 1,333 of the table's
  1,334 pages. Without any index the same query took 5.9 ms.

The index on (`tenant_id`, `created_at`) pays off once the list has pages. The first 50 rows, which the API does not
ask for today, took 0.083 ms through it and read 38 pages instead of 1,349.

| Other requests | Database time of the query | Index |
| --- | --- | --- |
| `GET /v1/projects/:id` | 0.023 ms | `projects_tenant_id_id_unique` |
| `PATCH /v1/projects/:id` | 0.041 ms | `projects_tenant_id_id_unique` |

## What the tests prove

The API tests run against real Postgres and Redis, connected as `tf_app`, without database mocks.

| Suite | Tests | Command |
| --- | --- | --- |
| API, all of the below included | 441 | `pnpm test` runs this and the next two |
| Web app, without a browser | 85 | |
| Shared package | 79 | |
| Isolation: every tenant table and route, with a session and with an API key | 75 | `cd apps/api && pnpm test isolation` |
| Concurrency: 8 races and 4 bursts, 10 runs each or more | 130 | `cd apps/api && pnpm test concurrency` |
| Browser, against the production builds | 53 | `pnpm test:e2e`, once after `cd apps/web && pnpm exec playwright install chromium` |

All passed in the last run, on 31 December 2026. CI runs them on every push to `dev`, `stage` and `main`, and on pull
requests ([ci.yml](.github/workflows/ci.yml)).

Each race below runs at least 10 times. The requests really overlap: the test holds the row they all need until
Postgres reports every one of them as waiting. To check that the tests can fail, the protection was taken out:

| Race | Without its protection |
| --- | --- |
| Two owners demote each other, or both leave | All 30 runs failed: no lock on the tenant and its owners |
| An invitation accepted twice | All 10 failed: invitation not locked. The database still allowed only one membership, but the second answer was wrong |
| Two invitations for one email | All 10 failed: no unique index |
| A refresh token used twice, or reused during a rotation | All 20 failed: no lock on the session |
| Five rotations of one key | All 20 failed, with five new keys instead of one: key not locked |
| Rate limits, 50 to 120 requests at once | All 40 failed, with up to 31 allowed instead of 20 on FREE: count and add as separate commands |

The isolation suite finds the tenant tables in the Postgres catalogs. A new one without cases, or a new route that
is not in the route matrix, fails the tests.

## The dashboard

| | |
| --- | --- |
| ![Projects with the workspace switcher](docs/screenshots/projects.png) | ![Members and invitations](docs/screenshots/members.png) |
| ![API keys](docs/screenshots/api-keys.png) | ![Usage](docs/screenshots/usage.png) |

The names are demo data, and the traffic in the usage picture is made up. More in
[docs/screenshots](docs/screenshots).

## What it does not do

- **Accounts:** email addresses are not verified, passwords cannot be reset or changed, and there is no second
  factor. Signup tells whether an email is taken, and is not rate limited.
- **Login limit:** it counts per address and email only after two settings are made for your host
  ([docs/deploy.md](docs/deploy.md), step 5). Without them it is per email for everyone who uses the dashboard, so
  anyone can block an email for up to 15 minutes. Someone with many addresses gets five attempts from each.
- **Lists:** only the audit log has pages. Projects, members, invitations and API keys come in full.
- **Workspaces:** no route deletes one, and the dashboard cannot rename or leave one, though the API can. The plan
  changes only in the database.
- **Audit log:** covers members, invitations, API keys and the workspace name, not projects.
- **Operations:** no metrics or tracing, and it has not been deployed. The images and the steps in
  [docs/deploy.md](docs/deploy.md) were tested locally.

## Roadmap

- Billing, which would set the plan
- Single sign-on
- Limits per API key, next to the one per tenant
- Export of the audit log

## Documents

- [Architecture](docs/architecture.md): schema, policies, sessions, limits, usage
- [Route matrix](docs/route-matrix.md)
- [Deploying](docs/deploy.md)
- [Progress log](docs/PROGRESS.md): what was built in which order, and what was decided on the way
- [Two-minute walkthrough](docs/loom-script.md)
