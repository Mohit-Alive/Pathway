# syntax=docker/dockerfile:1
#
# PathwayAI: Next.js 16 app. The database is Neon (hosted Postgres), so there is no DB in this image.
#
# Targets:
#   runner  (default)  minimal production server, runs as the non-root `node` user
#   tools              full dependencies + source, for one-off `drizzle-kit migrate` / `db:seed`
#
#   docker build -t pathwayai --build-arg NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_... .
#
# Secrets (DATABASE_URL, CLERK_SECRET_KEY, GROQ_API_KEY) are NEVER build args: they are passed at
# runtime only, so they cannot end up in image layers or `docker history`.

ARG NODE_VERSION=22
ARG PNPM_VERSION=12.25.1

FROM node:${NODE_VERSION}-bookworm-slim AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@${PNPM_VERSION} && npm cache clean --force
WORKDIR /app

# ---- deps: install from the lockfile (cached until package.json / pnpm-lock.yaml change) ----
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

# ---- tools: one-off migrations and seeding against Neon (see docker-compose.yml, profile "tools") ----
FROM deps AS tools
COPY . .
CMD ["pnpm", "exec", "drizzle-kit", "migrate"]

# ---- builder: production build ----
FROM deps AS builder
COPY . .

# NEXT_PUBLIC_* values are inlined into the browser bundle at build time, so they must be known
# here. They are public by design (the Clerk *publishable* key), unlike the secrets above.
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
ARG NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
ARG NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/dashboard
ARG NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/onboarding
ENV NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY \
    NEXT_PUBLIC_CLERK_SIGN_IN_URL=$NEXT_PUBLIC_CLERK_SIGN_IN_URL \
    NEXT_PUBLIC_CLERK_SIGN_UP_URL=$NEXT_PUBLIC_CLERK_SIGN_UP_URL \
    NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=$NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL \
    NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=$NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL

# lib/db/client.ts throws at import time when DATABASE_URL is unset, and `next build` imports every
# route module. The pool never connects during the build, so a placeholder is enough; it is set for
# this one command only and is not stored in the image. The real value is supplied at runtime.
RUN NEXT_OUTPUT=standalone \
    DATABASE_URL="postgresql://build:build@build.invalid/build" \
    pnpm build

# ---- runner: what you actually deploy ----
FROM node:${NODE_VERSION}-bookworm-slim AS runner
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app

COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static

USER node
EXPOSE 3000

# Liveness only (?shallow=1): it must not query Neon, or the check would keep the database awake.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health?shallow=1').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

CMD ["node", "server.js"]
