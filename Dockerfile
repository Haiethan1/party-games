# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@12.10.1 && pnpm config set store-dir /pnpm/store
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# --parents keeps each path, so new packages and games need no edit here
COPY --parents apps/*/package.json packages/*/package.json games/*/package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS server-build
COPY apps/server ./apps/server
COPY packages/game-kit ./packages/game-kit
COPY packages/platform ./packages/platform
COPY games ./games
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter @party-games/server deploy --prod /prod/server

FROM node:22-alpine AS server
WORKDIR /app
ENV NODE_ENV=production
COPY --from=server-build --chown=node:node /prod/server /app
RUN mkdir -p /app/logs && chown node:node /app/logs
USER node
EXPOSE 3001
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3001/healthz || exit 1
# shortcut: runs TS via tsx, bundle with esbuild when startup/size matters
CMD ["node", "--import", "tsx", "src/main.ts"]

FROM deps AS web-build
COPY tsconfig.base.json tsconfig.json ./
COPY packages ./packages
COPY games ./games
COPY apps/web ./apps/web
ARG VITE_SERVER_URL=""
ENV VITE_SERVER_URL=${VITE_SERVER_URL}
RUN pnpm --filter @party-games/web build

FROM nginxinc/nginx-unprivileged:alpine AS web
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
