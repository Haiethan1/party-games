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
- `server` exposes `GET /healthz` (`200 ok`) and `GET /leaderboard?group=default` (`200` JSON `[{ name, points }]`, provisional unauthenticated read-only endpoint until invite-login lands) and connects to `web` internally on `:3001`.
- **Restarts:** with `DATABASE_URL` set, started games are logged move by move and come back after a server restart (lobbies do not). The log holds seeds and seat tokens and is deleted when the game is recorded.
- **Points ledger storage:** when `DATABASE_URL` is set (wired automatically in `compose.yaml`), `server` runs SQL migrations at startup and persists zero-sum points settlements to Postgres; when `DATABASE_URL` is unset (e.g. `pnpm dev:server`), `server` uses an in-memory ledger.

## Invite login (groups and accounts)

The server runs with `REQUIRE_AUTH=1` by default in Compose and Kubernetes: every socket and the leaderboard need a session. Accounts are made by redeeming an invite link and picking a username and password, and points are tracked per account inside a group.

```bash
# First group + first invite (needs the stack running; prints "invite path: /join/<token>")
docker compose exec server node --import tsx src/createGroup.ts "Friends"
# Open http://localhost:8080/join/<token>, pick a username and password. Logged-in members can mint more invites in the app.
```

- Invites last 7 days and work 10 times. Only hashes of invites and session tokens are stored.
- A session lives in the browser (localStorage) and expires after 90 days without use. Logging out ends it on the server. Log in again with the username and password; one login is active per account, so logging in on another device logs out the first.
- Usernames are unique, ignoring case. Passwords are 8-128 characters and stored only as salted scrypt hashes. Guesses are limited per address and per username (10, then one a minute).
- Forgotten password: `docker compose exec server node --import tsx src/resetPassword.ts "Username"` prints a temporary one, which the player changes in the app.
- `REQUIRE_AUTH=0` (Compose) gives the old open mode for throwaway dev. Never expose open mode publicly.
- **Do not publish through any public tunnel (Cloudflare, Tailscale Funnel) unless `REQUIRE_AUTH=1`.**

## Tailnet-only exposure (Tailscale Serve)

Expose the local Compose port only to your tailnet:

```sh
tailscale serve --bg 8080
```

Set `ALLOWED_ORIGINS` in `.env` to your tailnet origin (for example `https://your-host.tailnet.ts.net`) before restarting Compose.

> To publish to the internet with a Cloudflare quick tunnel, follow [NAS.md](NAS.md). It requires `REQUIRE_AUTH=1` (the Compose default).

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
