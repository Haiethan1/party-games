# Running party-games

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
- **Restarts:** with `DATABASE_URL` set, open rooms and their settings, seats, and scores come back after a server restart; running games are logged move by move. The recovery log holds seeds and seat tokens and is deleted when the room closes. Finished games are also kept without seat tokens. `server` runs SQL migrations at startup when `DATABASE_URL` is set.

## Replaying finished games

List saved games, or pass an id to print their moves and final points:

```sh
docker compose exec server node --import tsx src/replay-cli.ts [id]
```

From a checkout with dependencies installed and `DATABASE_URL` set, run `pnpm --filter @party-games/server exec tsx src/replay-cli.ts [id]`. Omit `[id]` to list games. The newest 100 finished games are retained. Each record stores the game id, seed, configuration, player ids and actions with their timestamps; it does not store player names, seat tokens, client ids, room codes or passwords. An old log may stop replaying after a rules change.

## Playing

No accounts: open the site, type a display name, create a room and share its link or 4-letter code. Scores belong to the lobby; there is no group leaderboard.

Anyone who has the address can play. Each visitor address (an IPv6 /64) is rate limited and can have 10 rooms it created open at once; the server holds 500, and a room nobody is connected to is dropped after 30 idle minutes.

## Tailnet-only exposure (Tailscale Serve)

Expose the local Compose port only to your tailnet:

```sh
tailscale serve --bg 8080
```

Set `ALLOWED_ORIGINS` in `.env` to your tailnet origin (for example `https://your-host.tailnet.ts.net`) before restarting Compose.

> To publish to the internet with a Cloudflare quick tunnel, follow [NAS.md](NAS.md). To try it from the PC, run `pnpm tunnel` (starts the stack with its tunnel and prints the address; `pnpm tunnel stop` ends it). Anyone with the address can play.

## Multi-arch builds

Build for both `amd64` (PC / x86 NAS) and `arm64` (Raspberry Pi / ARM NAS):

```sh
docker buildx build --platform linux/amd64,linux/arm64 --target server -t party-games-server:latest .
docker buildx build --platform linux/amd64,linux/arm64 --target web -t party-games-web:latest .
```

## Operator view

A read-only page with server uptime and memory, rooms in progress and waiting for each game, connected players, spectators and the latest server errors. It shows no names, room codes, cards, chat, reports or error text. History and graphs stay in Grafana (below); this is the live snapshot.

It is off until `OPS_PASSWORD` (16 or more letters and digits, for example `openssl rand -hex 16`; Compose rewrites `$`) is set in `.env`. After `docker compose up -d`, open `http://127.0.0.1:3002` and log in with any username and that password. It has its own port, which nginx and the tunnel never proxy; keep it that way.

Outside Docker, set `OPS_PASSWORD` for `pnpm dev:server`. The error list holds 50 entries and empties on restart; the full detail is in the server log.

## Logs

Search the server logs for `client.report` to find browser error reports and player notes. Entries include the room, player, game, and app version.

For NAS logs after a session, see [NAS.md](NAS.md#logs-after-a-session).

All services log to `stdout`/`stderr`, collected by Docker's log driver:

```sh
docker compose logs -f
docker compose logs -f server
```

With the observability profile on, the same lines are also sent over OTLP to Loki (query `{service_name="party-games-server"}` in Grafana). The server emits structured single-line JSON logs with sensitive keys (`seed`, `seatToken`, `token`, `hand`, `hands`, `state`, `view`, `action`, `payload`) stripped before serialization.

## Observability (optional Compose profile)

OpenTelemetry tracing and metrics are disabled by default (when `OTEL_EXPORTER_OTLP_ENDPOINT` is unset or empty, telemetry is a no-op). To run the full local observability stack (`otel-collector`, `prometheus`, `alertmanager`, `loki`, `tempo`, `grafana`):

```sh
# Set GRAFANA_ADMIN_PASSWORD and OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318 in .env (or inline)
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318 GRAFANA_ADMIN_PASSWORD=change-me docker compose --profile observability up --build
```

- **Grafana:** `http://127.0.0.1:3000` (anonymous access disabled; log in as `admin` / `$GRAFANA_ADMIN_PASSWORD`). Pre-provisioned Prometheus, Loki, and Tempo datasources plus the **Party Games Server** dashboard (`pg_active_rooms`, `pg_connected_players`, `pg_action_duration_seconds` p95, `pg_reconnects_total`, `pg_rejected_actions_total`).
- **Alertmanager:** `http://127.0.0.1:9093` (local-only UI). Prometheus evaluates `deploy/observability/alerts.yml` and sends alerts to a `null` receiver by default; edit `deploy/observability/alertmanager.yml` to add an external receiver.
- **OTel Collector:** accepts OTLP gRPC (`:4317`) and HTTP (`:4318`) internally, exports traces to Tempo (`:4317`), metrics to Prometheus scrape (`:8889`), and logs to Loki (`/otlp`).
- **Default `docker compose up`:** unaffected and runs only `postgres`, `server`, and `web`.

## Pi / NAS hosting notes

- **Architecture:** `linux/arm64` (Raspberry Pi 5) or `linux/amd64` (most NAS boxes).
- **Hardware:** **8 GB RAM + SSD** recommended. Avoid SD cards for Postgres data and upcoming observability storage; 4 GB RAM will be tight once Postgres + Redis + the full Grafana/Loki/Tempo/Prometheus stack runs.
