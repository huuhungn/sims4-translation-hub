# syntax=docker/dockerfile:1.7

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# libc6-compat covers native/transitive packages that expect glibc symbols.
RUN apk add --no-cache libc6-compat

FROM base AS deps
COPY package.json package-lock.json ./
# `npm ci` does not resume a download that breaks off (`network read ETIMEDOUT`). The cache mount keeps what has arrived,
# so the next try only fetches the rest; the lockfile's integrity hashes still check every package.
RUN --mount=type=cache,id=sims4-npm-deps,target=/npm-cache \
  for try in 1 2 3 4 5; do npm ci --cache /npm-cache --prefer-offline --maxsockets 5 && exit 0; sleep 5; done; exit 1

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN mkdir -p public

ENV NODE_ENV=production
ENV SKIP_ENV_VALIDATION=1
RUN npm run build

FROM base AS runner

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup -S nodejs && adduser -S nextjs -G nodejs && chown nextjs:nodejs /app

# Install production dependencies for worker execution. `tsx` is a production
# dependency because the worker entrypoint is TypeScript. Installing as nextjs
# gives node_modules the runtime owner without a `chown -R` layer that copies it.
COPY --chown=nextjs:nodejs package.json package-lock.json ./
USER nextjs
# A cache of its own: this step runs as nextjs and cannot write into files that root left in the other one.
# npm exits 0 when an optional platform package fails to download; loading sharp makes that count as a failed try.
RUN --mount=type=cache,id=sims4-npm-runner,target=/npm-cache,mode=0777 \
  for try in 1 2 3 4 5; do npm ci --omit=dev --cache /npm-cache --prefer-offline --maxsockets 5 && node -e "require('sharp')" && exit 0; sleep 5; done; exit 1

# Next standalone output for the web process.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# Source files needed by `node --import tsx run-worker.ts`.
COPY --from=builder --chown=nextjs:nodejs /app/app ./app
COPY --from=builder --chown=nextjs:nodejs /app/components ./components
COPY --from=builder --chown=nextjs:nodejs /app/contracts ./contracts
COPY --from=builder --chown=nextjs:nodejs /app/data ./data
COPY --from=builder --chown=nextjs:nodejs /app/db ./db
COPY --from=builder --chown=nextjs:nodejs /app/domain ./domain
COPY --from=builder --chown=nextjs:nodejs /app/hooks ./hooks
COPY --from=builder --chown=nextjs:nodejs /app/lib ./lib
COPY --from=builder --chown=nextjs:nodejs /app/services ./services
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts
COPY --from=builder --chown=nextjs:nodejs /app/types ./types
COPY --from=builder --chown=nextjs:nodejs /app/workers ./workers
COPY --from=builder --chown=nextjs:nodejs /app/run-worker.ts ./run-worker.ts
COPY --from=builder --chown=nextjs:nodejs /app/tsconfig.json ./tsconfig.json

EXPOSE 3000

# Compose overrides this for the worker with `node --import tsx run-worker.ts`.
CMD ["node", "server.js"]
