# Running party-games

> [!NOTE]
> **Unverified container builds:** `Dockerfile` image builds are unverified (written without a running Docker daemon). Only `docker compose config` syntax/interpolation validation has been run locally.

## Local dev

```sh
pnpm install
pnpm dev:server   # runs tsx apps/server/src/main.ts on :3001
pnpm dev:web      # runs pnpm --filter @party-games/web dev on :5173
```

## Docker Compose (local / home server)

```sh
cp .env.example .env
# Edit .env and set a strong POSTGRES_PASSWORD
docker compose up --build
```

- Web + proxied `/socket.io/` are bound only to `127.0.0.1:8080`.
- `postgres` is internal-only on the Compose network (not published to the host).
- `server` exposes `GET /healthz` (`200 ok`) and connects to `web` internally on `:3001`.

## Tailnet-only exposure (Tailscale Serve)

Expose the local Compose port only to your tailnet:

```sh
tailscale serve --bg 8080
```

Set `ALLOWED_ORIGINS` in `.env` to your tailnet origin (for example `https://your-host.tailnet.ts.net`) before restarting Compose.

> [!WARNING]
> **Do NOT use `tailscale funnel`.** Public internet exposure is gated on invite-link login (issue #8) and room-layer hardening (issue #31).

## Multi-arch builds

Build for both `amd64` (PC / x86 NAS) and `arm64` (Raspberry Pi / ARM NAS):

```sh
docker buildx build --platform linux/amd64,linux/arm64 --target server -t party-games-server:latest .
docker buildx build --platform linux/amd64,linux/arm64 --target web -t party-games-web:latest .
```

## Logs

All services log to `stdout`/`stderr`, collected by Docker's log driver:

```sh
docker compose logs -f
docker compose logs -f server
```

(Centralized logs/metrics via OTel, Loki, Prometheus, and Grafana arrive in Phase 2.)

## Pi / NAS hosting notes

- **Architecture:** `linux/arm64` (Raspberry Pi 5) or `linux/amd64` (most NAS boxes).
- **Hardware:** **8 GB RAM + SSD** recommended. Avoid SD cards for Postgres data and upcoming observability storage; 4 GB RAM will be tight once Postgres + Redis + the full Grafana/Loki/Tempo/Prometheus stack runs.
