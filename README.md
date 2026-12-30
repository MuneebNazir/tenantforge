# TenantForge: a multi-tenant B2B SaaS core

NestJS API, Next.js dashboard, PostgreSQL with Row-Level Security, Redis.

## Quick start

Needs Node 24, pnpm 12 and Docker.

```sh
cp .env.example .env
docker compose up -d --wait
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm dev
```

- Web: http://localhost:3100
- API: http://localhost:4100/health
- Mailpit: http://localhost:8025

`pnpm db:seed` prints the password of the seeded users, such as `owner@acme.test`.

Run the checks with `pnpm lint && pnpm typecheck && pnpm build && pnpm test`, and the browser tests with
`pnpm test:e2e` (see [CLAUDE.md](CLAUDE.md) for what they need). Pictures of every page are in
[docs/screenshots](docs/screenshots).

See [docs/architecture.md](docs/architecture.md) for the schema, policies and database roles.
