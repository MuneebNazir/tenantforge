# Architecture

## Overview

```
Browser -> Next.js (apps/web) -> NestJS API (apps/api) -> Postgres (RLS)
Programs, with an API key ------> /v1 of the same API  -> Redis (rate limits, usage counts)
```

Every tenant shares one database and one schema. The API scopes its queries to a tenant, and
Postgres RLS enforces the same boundary underneath, so a query that forgets its `WHERE` still
returns only the current tenant's rows.

The browser never calls the API directly. It calls `/api/*` on the web app's own origin, and a Next.js
rewrite forwards that to `API_INTERNAL_URL` without the prefix. Headers and cookies pass through both ways:
`Origin`, `Set-Cookie`, `X-RateLimit-*` and `Retry-After`. Nothing outside `/api` is forwarded.
`next build` writes `API_INTERNAL_URL` into the build, so changing it needs a new build.

### Whose address the API sees

A login is limited per address and email. Every request from the dashboard reaches the API from the web server,
so the web app has to say who is behind it:

```
browser -> the host's edge -> Next.js -> API
           adds the address   src/proxy.ts takes that       believes the address
           to the end of      entry and sends it on with    only next to the
           X-Forwarded-For    WEB_PROXY_SECRET              right secret
```

- Next.js passes on an `X-Forwarded-For` that a browser sent, and the API is public too, for `/v1`. So the API
  never takes the visitor's address from that header alone. `src/proxy.ts` counts `WEB_TRUSTED_PROXY_HOPS` entries
  from the right, where the host's own proxies write, and removes every address header the browser sent.
- It sends the address as `x-tenantforge-client-ip`, with `x-tenantforge-proxy-secret`. The API
  (`auth/client-address.ts`) compares the secret in constant time. A wrong or missing one means that the header is
  ignored. Neither header reaches the browser, and `AppLogger` masks the secret.
- For callers that reach the API directly, `TRUST_PROXY_HOPS` is Express's `trust proxy`, as a number. `true` is
  refused, since it would take the address from the client.
- IPv6 addresses count per /64, the block that one customer usually gets.

**Nothing is trusted by default.** Without these settings the API sees the web server's address, so the login limit
is per email only for everyone who uses the dashboard: 5 attempts by anyone block that email for up to 15 minutes.
With them, only the address that made the attempts is blocked. What remains: someone with many addresses gets 5
attempts from each. A number of hops higher than the real one lets a visitor choose their address.

## Database roles

`docker/postgres/init/01-roles-and-databases.sh` creates these on an empty volume, along with the
`tenantforge` and `tenantforge_test` databases.

| Role | Used by | Rights |
| --- | --- | --- |
| `tf_migrator` | Migrations, seeds, test fixtures (`MIGRATION_DATABASE_URL`) | Owns both databases and every table |
| `tf_app` | The API and the tests (`DATABASE_URL`) | SELECT, INSERT, UPDATE, DELETE on tables in `public`; EXECUTE on the two lookup functions |

`tf_app` owns nothing, has no BYPASSRLS, and cannot create objects, temporary tables included.
Default privileges give it row access to every table `tf_migrator` creates later in `public`.
Drizzle's migrations table is in the `drizzle` schema, which `tf_app` cannot use.

RLS does not apply to a table's owner unless FORCE ROW LEVEL SECURITY is on. It is off on purpose:
the lookup functions run as the owner and must read rows before a tenant is known. Isolation rests on
`tf_app` not being the owner, which `test/db/catalog.test.ts` checks.

## Schema

Defined in `apps/api/src/db/schema.ts`. Primary keys are UUIDs unless noted, times are `timestamptz`,
emails and slugs are `citext`.

Global tables, no RLS:

| Table | Notes |
| --- | --- |
| `users` | Unique `email` |
| `refresh_tokens` | Unique `token_hash`; indexes on `user_id` and `family_id` |

Tenant tables, RLS on all:

| Table | Notes |
| --- | --- |
| `tenants` | Unique `slug`; `plan` is FREE or PRO |
| `memberships` | Primary key (`tenant_id`, `user_id`); `role` is OWNER, ADMIN or MEMBER |
| `invitations` | Unique `token_hash`; one pending invitation per (`tenant_id`, `email`), by partial unique index |
| `api_keys` | Unique `key_hash`; `rotated_from` references a key of the same tenant |
| `projects` | Created by a user (`created_by`) or an API key (`created_by_api_key_id`); a check allows exactly one |
| `usage_rollups` | No id. Unique (`tenant_id`, `bucket_start`, `api_key_id`) NULLS NOT DISTINCT, so requests without a key share one row per bucket |
| `audit_log` | `target_id` is text, `metadata` is jsonb |

- `api_keys` and `projects` have a unique (`tenant_id`, `id`), so other tables can reference them with
  a composite foreign key that cannot cross tenants. `usage_rollups` and `projects` do this.
- (`tenant_id`, `created_at` DESC) indexes are for reading the newest rows of a tenant. The audit log does that
  page by page. The list of projects has no pages, and Postgres reads it through (`tenant_id`, `id`) instead;
  `pnpm db:explain` shows the plans.
- Deleting a tenant deletes all its rows. Deleting a user who created a project, key or invitation is
  blocked; their audit entries stay, with `actor_user_id` set to null.

## Row-level security

The policies read two settings: `app.tenant_id` and `app.user_id`. In SQL the current tenant is:

```sql
NULLIF(current_setting('app.tenant_id', true), '')::uuid
```

`current_setting` returns NULL if the setting was never used on the connection, but an empty string
once an earlier transaction-local value has ended. `NULLIF` turns that into NULL too; without it
`''::uuid` would raise an error on a reused connection. NULL matches no rows.

| Table | Command | Condition |
| --- | --- | --- |
| Every table with a `tenant_id` | ALL (USING and WITH CHECK) | `tenant_id` is the current tenant |
| `memberships` | SELECT, additional | No tenant is set, and `user_id` is the current user |
| `tenants` | SELECT | `id` is the current tenant; or no tenant is set and the current user has a membership in it |
| `tenants` | INSERT, UPDATE, DELETE | `id` is the current tenant |

All policies apply to `tf_app`. Permissive policies are combined with OR, which is why the two
user-based rules require that no tenant is set: otherwise a user's other workspaces would be visible
inside `withTenant`.

To create a tenant, generate its id first and insert it inside `withTenant(newId, ...)`.

## Access layer

`apps/api/src/db` exports three things through `index.ts`:

| | Context | Sees |
| --- | --- | --- |
| `DbService.withTenant(tenantId, userId, fn)` | Both settings; `userId` may be null | One tenant's rows |
| `DbService.withUser(userId, fn)` | `app.user_id` only | The user's memberships and their tenants |
| `GlobalDbService` | None | `users`, `refresh_tokens`, the lookup functions |

`withTenant` and `withUser` open a transaction and call `set_config(name, value, true)`. The `true`
makes the value transaction-local, so it is gone when the connection returns to the pool. Ids are
checked to be UUIDs first, because an empty tenant id would mean "no tenant set" to the policies.

Feature services do not call `withTenant` themselves. `TenantDb.run(fn)` in `src/context` calls it
with the tenant and user of the current request; for an API key there is no user.
`TenantDb.runAsUser(fn)` is the same for what only a person may do: it fails if the caller is an API
key, and its type has a `userId` and `role`. Four flows call `withTenant` themselves: creating a
workspace, accepting an invitation, recording the use of an API key, and the usage flush, which has no
request. Queries inside a tenant may join `users` through a tenant table, to show names.

ESLint's `no-restricted-imports` stops code outside `src/db` from importing the raw client, `pg` or
`drizzle-orm/node-postgres`.

## Lookup functions

Two requests arrive with a secret and no known tenant: an API key and an invitation link. Each has a
SECURITY DEFINER function that takes the secret's hash and returns at most one row:

- `auth_find_api_key(hash)`: id, tenant_id, scopes, expires_at, revoked_at, plan
- `auth_find_invitation(hash)`: id, tenant_id, tenant_name, email, role, expires_at, accepted_at,
  revoked_at

They return expired and revoked rows as well; the caller decides. Both are owned by `tf_migrator`,
have `search_path` pinned to `pg_catalog, pg_temp` with every other name schema-qualified (`citext`
is in `public`), and are executable by `tf_app` only.

## Authentication

### Tokens and cookies

| Cookie | Content | Token valid | Path |
| --- | --- | --- | --- |
| `tf_access` | JWT (HS256, `JWT_SECRET`) with `sub`, `active_tenant_id` and `exp` only | 15 minutes | `/` |
| `tf_refresh` | 32 random bytes; the database has their SHA-256 hash | 7 days, one use | `REFRESH_COOKIE_PATH`, default `/auth` |

Both are httpOnly and SameSite=Lax, and Secure when `NODE_ENV=production`. Production refuses to start
with a missing `JWT_SECRET` or the one from `.env.example`.

`REFRESH_COOKIE_PATH` is the path as the browser sees it. The web app forwards `/api/*`, so `.env.example`
has `/api/auth`; with the API's default, `/auth`, the browser would not send the cookie.

The access cookie itself lasts 7 days, longer than the token in it, because a refresh reads the active
tenant from the expired token (its signature is still checked).

### Sessions

- **Signup** creates the user and signs them in, without a workspace. **Login** makes the workspace
  they joined first the active one. An unknown email costs the same argon2id work as a wrong password
  and gets the same answer. Signup does reveal that an email is taken (409).
- **Refresh** revokes the token it is given and issues the next one in the same family (one family is
  one login). A token that was already revoked revokes the whole family: the request gets 401 and the
  revocation is committed. Changes to a family hold an advisory lock, so of two parallel uses one
  succeeds and the other counts as reuse. A client must therefore never run two refreshes at once.
- **Refresh keeps the active tenant**, even if the user was removed from it. They get 403 until they
  switch, instead of silently writing to another workspace.
- **Switch** looks the requested id up among the user's own memberships and issues a new access token.
  An id that is not among them gets 404. This is the only place where a client names a tenant.
- **Logout** revokes the family and clears the cookies. It needs only the refresh token, so it works
  after the access token has expired. An access token copied elsewhere stays valid until it expires.

### Sessions in the web app

Pages are server components. They read their data from the API with the visitor's `tf_access` cookie and are
never cached. The browser does not send `tf_refresh` to pages, because of its path, so the Next.js server
cannot refresh a session. Only the browser does, in `apps/web/src/lib/session.ts`:

1. `src/proxy.ts` runs before every page and sends visitors without a `tf_access` cookie to
   `/login?next=...`. It does not judge the token; the API does.
2. If a page's request to the API is answered with 401, the page redirects to `/session/refresh?next=...`. That
   page refreshes in the browser and returns. If a request made by a script is answered with 401, the API
   client refreshes and repeats it once.
3. If the refresh is refused, the API has cleared the cookies, and step 1 leads to the login page. There is no
   way back to step 2 without a new login, so no loop.

Two refreshes must not overlap. Requests in one tab share one refresh, and tabs take turns with the Web Locks
API: whoever gets the lock first asks `/auth/me` whether a refresh is still needed. Signing in, signing out and
switching hold the same lock, so a slow refresh cannot undo them. If `/auth/me` fails for another reason,
nothing is refreshed. Two gaps are left: Web Locks need https or localhost, and a tab that is closed during
its refresh gives up the lock a moment before the new cookies arrive.

`next` only accepts a path on this site (`src/lib/safe-path.ts`). After signing in, signing out or switching, the
page is loaded anew, which drops everything the router had cached, and other tabs reload.

### Request pipeline

Four global guards run in this order:

1. `OriginGuard` (CSRF): POST, PUT, PATCH and DELETE need an `Origin` from `ALLOWED_ORIGINS`. A missing
   Origin is rejected too, since browsers always send it on these methods. This covers signup and login
   as well, where the attack is to sign a victim in to the attacker's account. Routes for API keys are
   exempt, because they ignore cookies. A key sent to a dashboard route changes nothing.
2. `AuthGuard`: the route decides what is accepted, and the other is ignored if it is sent.
   - Dashboard routes take the session cookie. The guard verifies the JWT, then reads the membership for
     (active tenant, user) from the database on every request and stores
     `{ kind: 'user', userId, tenantId, role }` in AsyncLocalStorage (`RequestContext`). A removed member
     or a changed role is noticed on the next request.
   - `/v1` routes take an API key and store `{ kind: 'api_key', apiKeyId, tenantId, scopes, plan }`.
3. `RateLimitGuard`: see "Rate limits". It runs before the next guard so that a request without the
   right scope counts too.
4. `PermissionGuard`: checks the role against the matrix in `packages/shared/src/permissions.ts`, or the
   scopes of the key.

Every route declares one access rule, and a route without one is refused:

| Decorator | Who |
| --- | --- |
| `@Public(tenant)` | Anyone |
| `@LoginOnly(tenant)` | Any signed-in user, also without a workspace |
| `@MemberOnly()` | Any member of the active tenant |
| `@RequirePermission(p)` | Members of the active tenant whose role has `p` |
| `@ApiKeyOnly()` | Any valid API key |
| `@RequireScope(s)` | API keys with the scope `s` |

The first two have no tenant context, so they state where the route gets a tenant from: `none`, `own_memberships`,
`requested_membership`, `invitation` or `new`. In the others the guard has set it.

### Routes

[route-matrix.md](route-matrix.md) lists every route with its auth, permission or scope, and where its tenant comes
from. `test/routes.test.ts` compares it with the running API.

## Members and owners

`owners:manage` belongs to OWNER only. It is needed, on top of the route's permission, to change or
remove an OWNER, to grant OWNER, and to create, resend or revoke an invitation as OWNER. Nobody changes
their own role.

A workspace always keeps an OWNER. Changing a role, removing and leaving first lock the tenant row,
then its OWNER rows in user id order, and only then read the roles they decide on, the actor's included.
So when two owners demote each other, the second finds that it is no longer an owner. The tenant row is
needed because a request that waited for the OWNER rows alone would not see an owner added meanwhile.

## Invitations

Create saves the invitation with the hash of a random token, then emails
`{WEB_URL}/invite/{token}` through the `Mailer` (SMTP; Mailpit locally) after the commit. If the email
fails the answer is 502 `EMAIL_NOT_SENT`; the invitation is kept and can be resent. Resend revokes the
row and inserts a new one, so the id changes and the old link answers 410. An expired invitation stays
in the pending list, and a new one for the same email replaces it.

The answers to create and resend contain the link, so that an owner or admin can also pass it on in
another way. They are marked `no-store`. This is the only time the API gives it out: the list does not
have it, because only the hash is stored. For an older invitation, resend makes a new link.

Accept takes the tenant from the token through `auth_find_invitation`, checks the user's email, then
enters that tenant, locks the invitation, checks it again and inserts the membership. An unknown token
is 404; a used, revoked or expired one is 410; another account's email is 403. Someone who is already a
member gets 409, and their role and the invitation stay as they are.

Creating a workspace or accepting an invitation does not switch to it; the client calls
`/auth/switch-tenant`.

## API keys

A key is `tf_live_` and 32 random bytes in base62, 51 characters in all. The database has its SHA-256
hash and its first 12 characters, to recognise it by. The full key is in the responses to create and
rotate, which are marked `no-store`, and nowhere else.

| Step | What happens |
| --- | --- |
| Create | Name, one or both scopes, optional expiry |
| Use | The key is hashed and looked up with `auth_find_api_key` on every request. Unknown, revoked and expired keys all get 401 `INVALID_API_KEY` |
| Rotate | One transaction adds a key with the same name, scopes and expiry (`rotated_from` is set) and revokes the old one |
| Rotate with `gracePeriodSeconds` (up to 7 days) | The old key gets that much time through `expires_at`, unless it expires sooner |
| Revoke | Sets `revoked_at`. Repeating it changes nothing |

Rotation locks the old key's row and refuses a key that already has a successor (409), so parallel
rotations create one new key. A revoked or expired key cannot be rotated.

A key belongs to the tenant, not to the person who made it: it keeps working when they leave.
`projects:write` does not include reading. `last_used_at` is written at most once a minute per key, which
a Redis key with an expiry of 60 seconds decides, and the request does not wait for it.

A key has no user and no role. A project it creates has `created_by` null and `created_by_api_key_id`
set. The audit log records what people do in the dashboard, including creating, rotating and revoking
keys; project changes are not in it, whether made by a person or by a key.

## Redis

`src/redis/redis.module.ts` makes the one connection. A command is sent now or fails now: nothing is
queued while Redis is away or sent again after a reconnect. A connection that does not answer for 2
seconds is dropped, and a new one is tried at least once a second. The API also starts without Redis.

Anything a request waits for goes through `FastRedis`, which gives up after 100 ms. A command that was
already sent can still run late, so after a timeout no more are sent until that one is settled. In an
outage only the requests in progress at its start wait 100 ms, and little is left to run afterwards.
`REDIS_DEADLINE_MS` replaces the 100 ms for tests that count requests exactly, since a busy machine can be slower.
Production refuses to start with it.

| Key | Content |
| --- | --- |
| `rl:{<tenantId>}`, `rl:user:<userId>`, `rl:login:<HMAC of IP and email>` | Sorted sets of the limiter |
| `usage:<minute>`, `usage:buckets` | Usage counts, and the minutes that have some |
| `key-used:<apiKeyId>` | Set for a minute after `last_used_at` was written |

## Rate limits

`src/redis/lua/sliding-window.lua` keeps one sorted set entry per allowed request, with its time in
milliseconds as the score. In one step it removes the entries that have left the window, counts the rest,
and adds the request if there is room. Redis runs scripts one at a time, so parallel requests, also to
different API servers, cannot pass on the same count. The time comes from Redis. A blocked request adds
nothing, so retrying does not postpone the recovery.

| Limit | Per | Without Redis |
| --- | --- | --- |
| `/v1`: 20 a minute on FREE, 100 on PRO | Tenant, all its keys together | Lets the request through |
| Dashboard routes that need a login: 300 a minute | User | Lets the request through |
| Login: 5 attempts in 15 minutes, successful ones included | Address (see [Whose address the API sees](#whose-address-the-api-sees)) and email | 503 `LOGIN_UNAVAILABLE` |

- Over the limit is 429 `rate_limited`, with `Retry-After` in whole seconds, rounded up.
- Every `/v1` response to a valid key has `X-RateLimit-Limit`, `X-RateLimit-Remaining` and
  `X-RateLimit-Reset`: the Unix time in seconds at which the oldest counted request leaves the window and
  a place comes free. That includes 400, 403, 404 and 429. A 401 has none, as there is no tenant to count
  for. Neither has a request that fails before it is authenticated: an unknown path or malformed JSON.
- A request that was let through without Redis shows the full limit as remaining. `GET /health` counts
  these in `rate_limit_skipped`, per API process since it started.
- The login limit is checked before the password hash is computed.
- `RATE_LIMIT_FREE`, `RATE_LIMIT_PRO` and `RATE_LIMIT_WINDOW_MS` replace the `/v1` limits and window.

## Usage metering

After each `/v1` decision the API adds one to `<tenantId>|<apiKeyId>|allowed` or `...|blocked` in the hash
of the current minute. The request does not wait for this, and a count that fails is lost. "Allowed" means
let through by the rate limit; the answer can still be a 403 or 404.

Every 15 seconds each API instance flushes the minutes that began at least 2 minutes ago. Per tenant,
inside `withTenant`, it writes the totals to `usage_rollups` and overwrites what is there. The bucket is
deleted once every tenant in it is written, so a failed flush is repeated, and two instances flushing
together write the same numbers. A tenant that fails does not hold up the others. Counts of keys or
tenants that no longer exist are dropped. A bucket that is never flushed expires after a day. This relies
on the clocks of the API servers and Redis being less than a minute apart.

`main.ts` starts the timer; tests call `UsageFlusher.flush(now)` instead. On shutdown the timer stops and
a flush in progress is finished before the connections close.

`GET /usage` returns 60 buckets of a minute for `1h`, or 96 of 15 minutes for `24h`. They start at whole
multiples of their length in UTC, are in order, and are zero where there was no traffic. A minute that is
in Redis is taken from there, otherwise from Postgres, never from both. If Redis does not answer,
`complete` is false and the latest minutes are missing. `GET /usage/live` shows how much of the rate limit
is in use, without using any.

## Dashboard

- Pages are server components that load their data with `src/lib/server/api.ts`: `no-store`, with only the
  access cookie. What changes data runs in the browser through `src/lib/api.ts` and then reloads the page's data.
- The same permission matrix as in the API decides which links, forms and buttons are shown.
  `src/lib/member-rules.ts` adds the rules about owners and one's own role. This is for clarity only; the API
  decides.
- A full API key is shown once, from the state of the dialog that created it. Closing the dialog drops it.
- An invitation link can be copied until the members page is left, since the API gives it out only once.

### Playground

`/playground` sends requests to `/api/v1/ping` with a key that the user enters, without cookies. The key is in the
state of the page only. The sending is in `src/lib/load-run.ts`, apart from React:

- **Burst** starts all requests at once; the browser may still queue some of them. **Paced** starts one per
  interval and does not wait for answers.
- **Wait and retry** stops sending after a 429 until the latest `Retry-After` has passed. A burst then sends one
  request, and after its answer as many as `X-RateLimit-Remaining` allows. Blocked requests are repeated.
- **Stop**, and leaving the page, aborts the requests in progress and clears the timers. The API may already have
  counted an aborted request.
- A 401 ends the run. Requests without an answer and other statuses are counted apart from 200 and 429. A 200
  with the full limit remaining was let through without Redis, and the page says that it was not counted.

## Logging

`AppLogger` masks the Authorization and Cookie headers, session cookies and API keys in everything the API
logs, as object properties and inside text.

## Errors

Every error is `{ "error": { "code", "message" } }`, including validation errors (400
`VALIDATION_FAILED`), unknown routes and unexpected errors. The last kind is logged, without query
parameters, and answered with a plain 500. The 503 from `/health` is a status report and keeps its own
fields.

## Audit log

`AuditService.record` takes the transaction of the action, so an action and its entry are saved
together or not at all. Actions: `workspace.renamed`, `member.role_changed`, `member.removed`,
`member.left`, `invitation.created`, `invitation.resent`, `invitation.revoked`, `invitation.accepted`,
`api_key.created`, `api_key.rotated`, `api_key.revoked`.

## Migrations

`apps/api/drizzle` holds, in order: the `citext` extension (hand-written), the tables and policies
(generated from `schema.ts`), the grants and lookup functions (hand-written), and the column for projects
created with an API key (generated). `pnpm db:migrate`
applies them, and the test run applies them to `tenantforge_test` with the same script, `src/db/migrate.ts`. It is
part of the build, so the API's image can run it too: see [deploy.md](deploy.md).

## Health

`GET /health` asks Postgres and Redis, and waits at most 2 seconds for each.

| Postgres | Redis | Answer |
| --- | --- | --- |
| up | up | 200 `{"status":"ok","database":"up","redis":"up","rate_limit_skipped":0}` |
| up | down | 200 with `"status":"degraded"` and `"redis":"down"` |
| down | any | 503 with `"status":"error"` and `"database":"down"` |

Without Redis the API still serves `/v1` and the dashboard; only signing in stops. A 503 would make a host that uses
this as its health check take the API out of service, and so undo that. To hear about a Redis outage, alert on
`status` or on `rate_limit_skipped`, not on the HTTP status.
