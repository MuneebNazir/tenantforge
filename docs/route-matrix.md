# Route matrix

Every route of the API and its four answers. `apps/api/test/routes.test.ts` reads this table and compares it with
the routes of the running API. It fails if a route is missing here, no longer exists, or differs in any answer.

| Route | Auth | Permission or scope | Tenant comes from |
| --- | --- | --- | --- |
| `GET /health` | public | none | none |
| `POST /auth/signup` | public | none | none |
| `POST /auth/login` | public | none | the user's own memberships |
| `POST /auth/refresh` | public | none | the user's own memberships |
| `POST /auth/logout` | public | none | none |
| `GET /auth/me` | session | any signed-in user | the user's own memberships |
| `POST /auth/switch-tenant` | session | any signed-in user | the id in the body, looked up among the user's own memberships |
| `GET /workspaces` | session | any signed-in user | the user's own memberships |
| `POST /workspaces` | session | any signed-in user | a new one, with an id made by the server |
| `PATCH /workspaces/current` | session | `tenant:update` | the active membership |
| `GET /members` | session | `members:read` | the active membership |
| `PATCH /members/:userId` | session | `members:update` | the active membership |
| `DELETE /members/:userId` | session | `members:remove` | the active membership |
| `POST /members/leave` | session | any role | the active membership |
| `GET /invitations` | session | `invitations:read` | the active membership |
| `POST /invitations` | session | `invitations:create` | the active membership |
| `POST /invitations/:id/resend` | session | `invitations:create` | the active membership |
| `DELETE /invitations/:id` | session | `invitations:revoke` | the active membership |
| `GET /invitations/preview` | public | none | the invitation its token belongs to |
| `POST /invitations/accept` | session | any signed-in user | the invitation its token belongs to |
| `GET /projects` | session | `projects:read` | the active membership |
| `POST /projects` | session | `projects:create` | the active membership |
| `GET /projects/:id` | session | `projects:read` | the active membership |
| `PATCH /projects/:id` | session | `projects:update` | the active membership |
| `DELETE /projects/:id` | session | `projects:delete` | the active membership |
| `GET /api-keys` | session | `api_keys:read` | the active membership |
| `POST /api-keys` | session | `api_keys:create` | the active membership |
| `POST /api-keys/:id/rotate` | session | `api_keys:rotate` | the active membership |
| `DELETE /api-keys/:id` | session | `api_keys:revoke` | the active membership |
| `GET /usage` | session | `usage:read` | the active membership |
| `GET /usage/live` | session | `usage:read` | the active membership |
| `GET /audit-log` | session | `audit_log:read` | the active membership |
| `GET /v1/ping` | API key | any scope | the key's row |
| `GET /v1/projects` | API key | scope `projects:read` | the key's row |
| `POST /v1/projects` | API key | scope `projects:write` | the key's row |
| `GET /v1/projects/:id` | API key | scope `projects:read` | the key's row |
| `PATCH /v1/projects/:id` | API key | scope `projects:write` | the key's row |
| `DELETE /v1/projects/:id` | API key | scope `projects:write` | the key's row |

## What the answers mean

- **public**: no login. All but `GET` still need an `Origin` from `ALLOWED_ORIGINS`.
- **session**: the `tf_access` cookie. **API key**: `Authorization: Bearer tf_live_...`. A route accepts one of the
  two and ignores the other.
- **the active membership**: the token names the active tenant, and the API reads the membership of that user in that
  tenant from the database on every request. Without one the answer is 403.
- **the user's own memberships**: the user is known, and the tenant is one of theirs. Login opens the workspace joined
  first; refresh keeps the active one from the signed access token.
- **the key's row**: the API key's own `tenant_id`, found by the hash of the key.
- **the invitation its token belongs to**: found by the hash of the token, which only the person invited has.

Some permissions depend on the data as well: `owners:manage` is needed on top to change, remove or invite an owner.
See "Members and owners" in [architecture.md](architecture.md).

## No tenant id from the client

`POST /auth/switch-tenant` is the only route where a client names a tenant. The id selects one of the user's own
memberships, and any other id gets 404, whether that tenant exists or not.

Two checks keep it that way:

- `apps/api/test/tenant-input.test.ts` looks at what each handler takes from the body, query, path and headers. A
  field named after a tenant or workspace fails the test, and so does input without a schema. Schemas drop the fields
  they do not know, so a tenant id sent anyway never reaches a handler.
- An ESLint rule in `apps/api/eslint.config.mjs` forbids reading the body, query, path or a tenant header from the
  raw request.

The same test runs both checks on code that breaks the rule, to show that they catch it.
