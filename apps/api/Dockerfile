# Build from the repository root: docker build -f apps/api/Dockerfile -t tenantforge-api .
FROM node:24.24.0-alpine AS base
WORKDIR /repo
RUN corepack enable
# The packages first: this layer is reused until the lockfile changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Only the store: fetch would also leave every package, tools included, in node_modules.
RUN pnpm fetch && rm -rf node_modules
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

FROM base AS build
RUN pnpm install --frozen-lockfile --offline --filter "@tenantforge/api..."
COPY . .
RUN pnpm --filter "@tenantforge/api..." run build

# The same versions from the lockfile, without the tools.
FROM base AS packages
RUN pnpm install --prod --frozen-lockfile --offline --filter "@tenantforge/api..."

FROM node:24.24.0-alpine
ENV NODE_ENV=production API_PORT=4100
WORKDIR /app
COPY --from=packages /repo/ ./
COPY --from=build /repo/packages/shared/dist packages/shared/dist
COPY --from=build /repo/apps/api/dist apps/api/dist
COPY apps/api/drizzle apps/api/drizzle
WORKDIR /app/apps/api
USER node
EXPOSE 4100
# 503 only when Postgres does not answer; see "Health" in docs/architecture.md.
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${API_PORT}/health"
# Migrations run from the same image, before the new version starts: node dist/db/migrate.js
CMD ["node", "dist/main.js"]
