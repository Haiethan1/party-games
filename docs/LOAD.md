# Load Testing

Load tests use [k6](https://k6.io/) against an isolated Docker Compose project (`pg-load`) running `postgres` and `server` directly on `server:3001`.

## Running

Start the isolated stack with auth disabled:

```sh
OPS_HOST_PORT=0 POSTGRES_PASSWORD=loadtest docker compose -p pg-load up -d --build postgres server
```

Run the Challenge 24 load test (`load/challenge24.js`):

```sh
docker run --rm -i --network pg-load_default grafana/k6 run - < load/challenge24.js
```

Override defaults (`5` games per second, `20` VUs, `1m` duration, `3` rounds per game) via environment variables:

```sh
docker run --rm -i --network pg-load_default \
  -e RATE=20 -e VUS=50 -e DURATION=2m -e ROUNDS=3 \
  grafana/k6 run - < load/challenge24.js
```

Tear down the isolated stack when finished:

```sh
docker compose -p pg-load down -v
```

## Thresholds

- `checks: ['rate>0.99']` — Fewer than 1% failed assertions across room creation, joining, starting, solving hands, action acks, and leaving.
- `action_ack_duration: ['p(95)<250']` — 95th percentile `game:action` acknowledgment latency under 250ms, matching the `HighActionLatencyP95` alert in `deploy/observability/alerts.yml`.
