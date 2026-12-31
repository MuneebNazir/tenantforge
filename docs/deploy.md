# Deploying

One host for the web app, one for the API, a managed Postgres and a managed Redis. Nothing here is specific to a
provider. The examples use `app.example.com` for the web app and `api.example.com` for the API.

```
browser --> app.example.com (web) --> api.example.com (API) --> Postgres, TLS
programs with an API key ----------->        /v1            --> Redis, TLS
```

You need Postgres 16 or newer (tested with 19), Redis 7 or newer (tested with 8), an SMTP server, and HTTPS on both
names, which hosts usually provide. Without HTTPS nobody can sign in: production cookies are `Secure`.

## 1. Create the two database roles

The API must connect as a role that owns nothing, or RLS does not apply to it. `docker/postgres/init` does this
locally as the superuser. A managed Postgres gives you an administrator that is not one, so use this instead.

As the administrator, with two different passwords from `openssl rand -hex 24`:

```sql
CREATE ROLE tf_migrator LOGIN PASSWORD 'migrator-password' NOCREATEDB NOCREATEROLE;
CREATE ROLE tf_app LOGIN PASSWORD 'app-password' NOCREATEDB NOCREATEROLE;
-- Needed only to make tf_migrator the owner.
GRANT tf_migrator TO CURRENT_USER;
CREATE DATABASE tenantforge OWNER tf_migrator;
REVOKE tf_migrator FROM CURRENT_USER;
```

Then connect to the new `tenantforge` database as `tf_migrator`, **before the first migration**:

```sql
REVOKE ALL ON DATABASE tenantforge FROM PUBLIC;
GRANT CONNECT ON DATABASE tenantforge TO tf_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tf_app;
-- Covers every table that a migration creates later.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tf_app;
```

Check it. Both columns must be `f`:

```sql
SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'tf_app';
```

Connection poolers: the API sets the tenant inside a transaction, so a pooler in transaction mode should work
too. That was not tested.

## 2. Settings

Templates with every variable: [apps/api/.env.example](../apps/api/.env.example) and
[apps/web/.env.example](../apps/web/.env.example). Set them in the secret store of the host. They do not belong in
an image or in git.

### API

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production`, already set in the image. Makes cookies `Secure` and refuses the example `JWT_SECRET` |
| `API_PORT` | The port that the host expects. Default 4100. `PORT` is not read |
| `DATABASE_URL` | As `tf_app`: `postgresql://tf_app:...@host:5432/tenantforge?sslmode=verify-full` |
| `REDIS_URL` | `rediss://default:...@host:6379`. `rediss` is TLS, with the certificate checked |
| `JWT_SECRET` | `openssl rand -base64 48`. Changing it ends every access token |
| `ALLOWED_ORIGINS` | `https://app.example.com`. Only pages from here may change something. Separate several with commas |
| `WEB_URL` | `https://app.example.com`, for links in emails |
| `REFRESH_COOKIE_PATH` | `/api/auth`, the path as browsers see it |
| `WEB_PROXY_SECRET` | `openssl rand -base64 48`, the same as in the web app. See step 5 |
| `TRUST_PROXY_HOPS` | `0`. Only matters for logins sent to the API directly. See step 5 |
| `SMTP_URL`, `MAIL_FROM` | `smtps://user:password@host:465`, and the sender |
| `RATE_LIMIT_*` | Empty for the limits of the plans |

Do not give the API `MIGRATION_DATABASE_URL`.

### Web app

| Variable | Value |
| --- | --- |
| `API_INTERNAL_URL` | `https://api.example.com`, or a private address if both hosts share a network. **Set it for the build**: `next build` writes it into the forwarding of `/api/*`, so another address needs another build |
| `PORT` | The port that the host expects. Default 3100 in the image |
| `WEB_PROXY_SECRET` | The same as in the API |
| `WEB_TRUSTED_PROXY_HOPS` | See step 5 |

### TLS

`sslmode=verify-full` and `rediss://` check the certificate against the public authorities that Node.js knows. If
the provider has an authority of its own, put its certificate in the container and point `NODE_EXTRA_CA_CERTS` at
the file. Do not turn the check off: with `sslmode=no-verify` anyone in between can read the data.

## 3. Build

From the root of the repository:

```sh
docker build -f apps/api/Dockerfile -t tenantforge-api .
docker build -f apps/web/Dockerfile --build-arg API_INTERNAL_URL=https://api.example.com -t tenantforge-web .
```

Both images run as the user `node`, have a health check and contain no secrets. `API_INTERNAL_URL` can be read
from the web image; it is an address, not a secret. A host that builds from source instead runs `pnpm install
--frozen-lockfile` and `pnpm build`, then `node apps/api/dist/main.js` for the API and `pnpm start` in `apps/web`.

## 4. Migrate, then start

Before each new version starts, run its migrations once, as `tf_migrator`:

```sh
docker run --rm -e MIGRATION_DATABASE_URL='postgresql://tf_migrator:...@host:5432/tenantforge?sslmode=verify-full' \
  tenantforge-api node dist/db/migrate.js
```

Most hosts call this a release or pre-deploy command. Then start the API, and after it the web app. Do not run the
seed: its accounts have a published password, and it refuses to run with `NODE_ENV=production`.

Health check of the API: `GET /health`. It answers 503 only when Postgres is down. When only Redis is down it
answers 200 with `"status": "degraded"`, because `/v1` and the dashboard still work then. A host that took the API
out of service for that would turn a Redis outage into an outage of everything. Alert on `degraded` separately.
Health check of the web app: `GET /login`.

## 5. Whose address the login limit counts

Five login attempts in 15 minutes are allowed per address and email. The API sees dashboard logins coming from the
web server, so the web app has to tell it the visitor's address, and it must not believe the visitor about that.
[How it works](architecture.md#whose-address-the-api-sees).

1. Set the same `WEB_PROXY_SECRET` in both apps.
2. Set `WEB_TRUSTED_PROXY_HOPS` to the number of proxies in front of the web app that add an address to
   `X-Forwarded-For`: usually 1, or 2 with a CDN before the host. Look it up in the host's documentation.
3. Check it. This claims another address in each of six attempts:

   ```sh
   for i in 1 2 3 4 5 6; do
     curl -s -o /dev/null -w '%{http_code}\n' https://app.example.com/api/auth/login \
       -H 'Origin: https://app.example.com' -H 'Content-Type: application/json' \
       -H "X-Forwarded-For: 192.0.2.$i" -d '{"email":"nobody@example.com","password":"wrong"}'
   done
   ```

   The sixth must be 429. If it is 401, the number is too high and **visitors can choose their address**. Then sign
   in with the same email from another network, such as a phone: 401 is right. 429 means that the number is too low,
   or that the secrets differ, which the API also logs.

`TRUST_PROXY_HOPS` is the same number for the API's own host. It only matters for logins sent to the API directly.
With 0, all of those count as one address, which is safe.

What stays limited:

- Without these settings everyone counts as one address, and anyone can keep an email from signing in for up to 15
  minutes with five wrong attempts.
- With them, someone who has many addresses gets five attempts from each, and can still lock out others behind the
  same address, such as an office. IPv6 is counted per /64.
- Signup is not rate limited. Put a limit in front of `/api/auth/signup` at the edge if the site is public.

## 6. After the first deploy

- Sign up at `https://app.example.com/signup` and create a workspace. Both session cookies must be `Secure` and
  `HttpOnly`.
- `curl https://api.example.com/health` shows `"status":"ok"`.
- Create an API key and call `https://api.example.com/v1/ping` with it.
- New workspaces are on the FREE plan. There is no billing: change `tenants.plan` in the database, as `tf_migrator`.

## Several API servers

They can run side by side: limits and usage counts are in Redis, sessions in Postgres. Their clocks must agree with
Redis to within a minute, which the usage flush relies on.
