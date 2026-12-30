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

## Migrations

`apps/api/drizzle` holds, in order: the `citext` extension (hand-written), the tables and policies
(generated from `schema.ts`), and the grants and lookup functions (hand-written). `pnpm db:migrate`
applies them, and the test run applies them to `tenantforge_test` with the same script.

## Health

`GET /health` returns 200 with `{"status":"ok","database":"up","redis":"up"}`. If either service does
not answer within 2 seconds it returns 503 with the same fields.
