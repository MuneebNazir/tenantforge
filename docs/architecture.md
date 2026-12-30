# Architecture

## Overview

```
Browser -> Next.js (apps/web) -> NestJS API (apps/api) -> Postgres (RLS)
                                                       -> Redis
```

Every tenant shares one database and one schema. The API scopes its queries to a tenant, and
Postgres RLS enforces the same boundary underneath, so a query that forgets its `WHERE` still
returns only the current tenant's rows.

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
| `projects` | |
| `usage_rollups` | No id. Unique (`tenant_id`, `bucket_start`, `api_key_id`) NULLS NOT DISTINCT, so requests without a key share one row per bucket |
| `audit_log` | `target_id` is text, `metadata` is jsonb |

- `api_keys` and `projects` have a unique (`tenant_id`, `id`), so other tables can reference them with
  a composite foreign key that cannot cross tenants. `usage_rollups` does this.
- Lists are served by (`tenant_id`, `created_at` DESC) indexes.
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

Feature services do not call `withTenant` themselves. `TenantDb.run(fn)` in `src/context` calls it with
the tenant and user of the current request. The exceptions are the two flows that enter a tenant from
outside: creating a workspace and accepting an invitation. Queries inside a tenant may join `users`
through a tenant table, to show names.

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

`REFRESH_COOKIE_PATH` is the path as the browser sees it. When the browser calls the API through the
Next.js rewrite of `/api/*`, set it to `/api/auth`; with the default, the browser would not send the
cookie.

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

### Request pipeline

Three global guards run in this order:

1. `OriginGuard` (CSRF): POST, PUT, PATCH and DELETE need an `Origin` from `ALLOWED_ORIGINS`. A missing
   Origin is rejected too, since browsers always send it on these methods. This covers signup and login
   as well, where the attack is to sign a victim in to the attacker's account.
2. `AuthGuard`: verifies the JWT, then reads the membership for (active tenant, user) from the database
   on every request and stores `{ kind: 'user', userId, tenantId, role }` in AsyncLocalStorage
   (`RequestContext`). A removed member or a changed role is noticed on the next request.
3. `PermissionGuard`: checks the role against the matrix in `packages/shared/src/permissions.ts`.

Every route declares one access rule, and a route without one is refused:

| Decorator | Who |
| --- | --- |
| `@Public()` | Anyone |
| `@LoginOnly()` | Any signed-in user, also without a workspace |
| `@MemberOnly()` | Any member of the active tenant |
| `@RequirePermission(p)` | Members of the active tenant whose role has `p` |

For API keys (`/v1`), add another access kind and another principal kind; the places are marked
"Milestone 3" in `auth.guard.ts`, `origin.guard.ts` and `request-context.ts`.

### Routes

| Route | Access |
| --- | --- |
| `GET /health` | public |
| `POST /auth/signup`, `/auth/login`, `/auth/refresh`, `/auth/logout` | public |
| `GET /auth/me`, `POST /auth/switch-tenant` | login |
| `GET /workspaces`, `POST /workspaces` | login |
| `PATCH /workspaces/current` | `tenant:update` |
| `GET /members` | `members:read` |
| `PATCH /members/:userId`, `DELETE /members/:userId` | `members:update`, `members:remove` |
| `POST /members/leave` | member |
| `GET /invitations` | `invitations:read` |
| `POST /invitations`, `POST /invitations/:id/resend` | `invitations:create` |
| `DELETE /invitations/:id` | `invitations:revoke` |
| `GET /invitations/preview?token=` | public |
| `POST /invitations/accept` | login |
| `/projects`: list, get, create, update, delete | `projects:read`, `:create`, `:update`, `:delete` |
| `GET /audit-log?limit=&cursor=` | `audit_log:read` |

`test/routes.test.ts` compares this list with the running API.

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

Accept takes the tenant from the token through `auth_find_invitation`, checks the user's email, then
enters that tenant, locks the invitation, checks it again and inserts the membership. An unknown token
is 404; a used, revoked or expired one is 410; another account's email is 403. Someone who is already a
member gets 409, and their role and the invitation stay as they are.

Creating a workspace or accepting an invitation does not switch to it; the client calls
`/auth/switch-tenant`.

## Errors

Every error is `{ "error": { "code", "message" } }`, including validation errors (400
`VALIDATION_FAILED`), unknown routes and unexpected errors. The last kind is logged, without query
parameters, and answered with a plain 500. The 503 from `/health` is a status report and keeps its own
fields.

## Audit log

`AuditService.record` takes the transaction of the action, so an action and its entry are saved
together or not at all. Actions: `workspace.renamed`, `member.role_changed`, `member.removed`,
`member.left`, `invitation.created`, `invitation.resent`, `invitation.revoked`, `invitation.accepted`.

## Migrations

`apps/api/drizzle` holds, in order: the `citext` extension (hand-written), the tables and policies
(generated from `schema.ts`), and the grants and lookup functions (hand-written). `pnpm db:migrate`
applies them, and the test run applies them to `tenantforge_test` with the same script.

## Health

`GET /health` returns 200 with `{"status":"ok","database":"up","redis":"up"}`. If either service does
not answer within 2 seconds it returns 503 with the same fields.
