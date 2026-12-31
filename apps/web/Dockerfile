# Build from the repository root, once for every address of the API:
# docker build -f apps/web/Dockerfile --build-arg API_INTERNAL_URL=https://api.example.com -t tenantforge-web .
FROM node:24.24.0-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Only the store: fetch would also leave every package, tools included, in node_modules.
RUN pnpm fetch && rm -rf node_modules
COPY . .
# next build writes this address into the forwarding of /api/*, so it cannot change later.
ARG API_INTERNAL_URL
ENV NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1
RUN test -n "$API_INTERNAL_URL" || { echo "Pass --build-arg API_INTERNAL_URL=<where this server reaches the API>"; exit 1; }
RUN pnpm install --frozen-lockfile --offline --filter "@tenantforge/web..." \
  && pnpm --filter "@tenantforge/web..." run build

FROM node:24.24.0-alpine
ARG API_INTERNAL_URL
# Pages read the address when they run. It has to be the one from the build, so do not set it again.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3100 API_INTERNAL_URL=$API_INTERNAL_URL
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3100
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/login"
CMD ["node", "apps/web/server.js"]
