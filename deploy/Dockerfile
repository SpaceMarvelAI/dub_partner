FROM public.ecr.aws/docker/library/node:20-slim AS base
# Prisma's query engine needs a real OpenSSL + CA trust store to validate the
# RDS server certificate over TLS — node:20-slim ships neither by default.
# Without this, every DB call fails with "self-signed certificate in
# certificate chain" (there's no root CA to validate against at all), and
# `prisma generate` logs "failed to detect the libssl/openssl version".
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app

# ---- deps: install once, cached across builds ----
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/utils/package.json packages/utils/package.json
COPY packages/email/package.json packages/email/package.json
COPY packages/tailwind-config/package.json packages/tailwind-config/package.json
COPY packages/tsconfig/package.json packages/tsconfig/package.json
COPY packages/cli/package.json packages/cli/package.json
COPY packages/hubspot-app/package.json packages/hubspot-app/package.json
COPY packages/stripe-app/package.json packages/stripe-app/package.json
COPY packages/embeds/core/package.json packages/embeds/core/package.json
COPY packages/embeds/react/package.json packages/embeds/react/package.json
RUN pnpm install --frozen-lockfile

# ---- build ----
FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Next.js build for this app (hundreds of routes) exceeds V8's default ~2GB
# old-space limit inside a container; raise it explicitly. The CodeBuild
# project runs BUILD_GENERAL1_LARGE (15GB RAM) — 4096 still OOM'd, so this
# leaves ~3GB headroom below the container ceiling instead of ~11GB unused.
ENV NODE_OPTIONS=--max-old-space-size=12288
# NEXT_PUBLIC_* vars are inlined into the JS bundle at build time. To keep one
# image for every environment, the build bakes in placeholder origins and
# deploy/runtime-env.sh (the entrypoint) swaps them for the container's own
# NEXT_PUBLIC_APP_DOMAIN / _PARTNERS_DOMAIN / _ADMIN_DOMAIN / _API_DOMAIN at
# start-up. Set those in the task/env settings, not here. An unset one falls
# back to the defaults in runtime-env.sh (the .com hosts below).
#
# Host layout. These MUST stay distinct: middleware.ts tests isAppHostname()
# first, so a host shared with the app would never reach the partner-portal or
# admin middleware.
#
#   partners.spacemarvel.com  workspace dashboard  (the main, public URL)
#   portal.spacemarvel.com    partner portal       (affiliates sign in here)
#   admin.spacemarvel.com     admin console        (staff only)
#
# The API host stays unset: the API already answers under /api/* on the app
# host, and api.dub.co is only upstream's convention.
#
# The ARGs only exist to override a placeholder for a one-off baked build.
ARG NEXT_PUBLIC_APP_DOMAIN=https://sm-app-domain.runtime.invalid
ARG NEXT_PUBLIC_PARTNERS_DOMAIN=https://sm-partners-domain.runtime.invalid
ARG NEXT_PUBLIC_ADMIN_DOMAIN=https://sm-admin-domain.runtime.invalid
ARG NEXT_PUBLIC_API_DOMAIN=https://sm-api-domain.runtime.invalid
ENV NEXT_PUBLIC_APP_DOMAIN=$NEXT_PUBLIC_APP_DOMAIN
ENV NEXT_PUBLIC_PARTNERS_DOMAIN=$NEXT_PUBLIC_PARTNERS_DOMAIN
ENV NEXT_PUBLIC_ADMIN_DOMAIN=$NEXT_PUBLIC_ADMIN_DOMAIN
ENV NEXT_PUBLIC_API_DOMAIN=$NEXT_PUBLIC_API_DOMAIN
RUN pnpm --filter web prisma:generate
# workspace packages (e.g. @dub/embed-react) must be built before web —
# `pnpm --filter web build` only runs web's own script, it doesn't build
# its workspace dependencies first (confirmed: web's typecheck fails with
# "Cannot find module '@dub/embed-react'" without this step)
RUN pnpm build:packages
RUN pnpm --filter web build
# the build cache (~4 GB) is not needed to run the app; dropping it keeps the image
# small and lets runtime-env.sh scan only what is served
RUN rm -rf apps/web/.next/cache

# ---- runtime ----
FROM public.ecr.aws/docker/library/node:20-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=build /app /app
WORKDIR /app/apps/web

RUN chmod +x /app/deploy/runtime-env.sh

EXPOSE 3000
ENTRYPOINT ["/app/deploy/runtime-env.sh"]
CMD ["pnpm", "start"]
