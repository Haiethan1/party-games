# party-games

Online versions of real-life party games (Challenge 24, 13, and more later) for friends.

## Prerequisites

- Node.js `>=22`
- pnpm `12.10.1`
- Docker and Docker Compose (for the containerized stack)

## Install

```sh
pnpm install
```

## Run

### Local dev

Run the server and web app in separate terminals:

```sh
pnpm dev:server   # Socket.IO server on :3001
pnpm dev:web      # Vite web app on :5173
```

### Docker Compose

```sh
cp .env.example .env
# Edit .env and set POSTGRES_PASSWORD
docker compose up --build
```

The web app and proxied `/socket.io/` are available at `http://127.0.0.1:8080`.

## Verify

```sh
pnpm --filter @party-games/web exec playwright install chromium   # once, before e2e
pnpm verify   # typecheck, lint, format:check, and unit tests (aliases pnpm verify:fast)
pnpm e2e      # Playwright end-to-end tests for @party-games/web (starts server + web)
```

## Docs

- [PLAN.md](PLAN.md) — architecture and design decisions
- [CONTRIBUTING.md](CONTRIBUTING.md) — workflow, checks, and PR rules
- [AGENTS.md](AGENTS.md) — instructions for AI coding agents
- [docs/ADDING_A_GAME.md](docs/ADDING_A_GAME.md) — step-by-step guide to adding a new game
- [docs/RUNNING.md](docs/RUNNING.md) — local dev, Docker, logs, observability, and hosting
- [docs/VERIFICATION.md](docs/VERIFICATION.md) — verification loop design
- [docs/RELEASING.md](docs/RELEASING.md) — release process
