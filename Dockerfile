# syntax=docker/dockerfile:1
FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

# Dependencies with the dev tree still in place: the build stage prunes it
# below, but the one-off migration job needs the Prisma CLI from it.
FROM base AS deps
# pnpm 12 keeps `overrides` in pnpm-workspace.yaml and records them in the
# lockfile; without the file a frozen install refuses with
# ERR_PNPM_LOCKFILE_CONFIG_MISMATCH.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack prepare pnpm@12.14.0 --activate && pnpm install --frozen-lockfile
COPY prisma ./prisma
RUN pnpm exec prisma generate

FROM deps AS build
COPY tsconfig*.json ./
COPY src ./src
COPY assets ./assets
RUN pnpm build
RUN pnpm prune --prod

# Migrations are deliberately separate from app startup:
# docker compose --env-file deploy/.env.production --profile tools run --rm migrate
#
# The one-off migration job (compose profile `tools`) keeps the full dependency
# tree: the Prisma CLI is a devDependency that the runtime stage prunes, and it
# never ships in the image production runs. It runs as the same unprivileged
# uid, with HOME on the container's writable /tmp so Prisma has a cache dir.
# It sits before `runtime` so a plain `docker build` still ends on the app.
FROM deps AS migrate
ENV HOME=/tmp
USER 10001:10001
# The real entry point, not the node_modules/.bin shim: the Node image's
# docker-entrypoint prepends `node` to a command it cannot resolve, and a shell
# shim is not JavaScript.
CMD ["node", "./node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
ENV PORT=3001
WORKDIR /app
RUN addgroup -S -g 10001 kfa && adduser -S -D -H -u 10001 -G kfa kfa
COPY --from=build --chown=kfa:kfa /app/dist ./dist
COPY --from=build --chown=kfa:kfa /app/node_modules ./node_modules
COPY --from=build --chown=kfa:kfa /app/prisma ./prisma
# Fonts and the brand mark the membership-card PDF is made of (stage 21). They
# are small, static and read-only, and a card cannot be rendered without them.
COPY --from=build --chown=kfa:kfa /app/assets ./assets
COPY --from=build --chown=kfa:kfa /app/package.json ./package.json
# The nightly backup runs inside this image (dist/scripts/run-backup.js) and
# shells out to pg_dump, so the PostgreSQL client is part of the runtime stage.
RUN apk add --no-cache postgresql-client
USER kfa
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD wget -q -O - http://127.0.0.1:3001/health || exit 1
CMD ["node", "dist/main.js"]
