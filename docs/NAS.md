# Running on the NAS

Docker Compose on the NAS, published with Tailscale Funnel. Kubernetes is not needed for this.

## 1. Check the machine

Run over SSH and keep the output:

```sh
uname -m                 # x86_64 or aarch64
free -h                  # RAM
df -h .                  # free disk where you will clone
docker compose version   # needs Compose v2
tailscale status         # is Tailscale on the host, and under what name?
```

If `tailscale` is not found but runs as a container, that container needs host networking, and the commands below run inside it (`docker exec <name> tailscale ...`).

## 2. Start the app

```sh
git clone https://github.com/Haiethan1/party-games.git
cd party-games
git switch develop       # main has no release yet
cp .env.example .env
```

Edit `.env`:

- `POSTGRES_PASSWORD`: a long random value, for example from `openssl rand -hex 24`.
- `ALLOWED_ORIGINS`: your Funnel address, for example `https://nas.your-tailnet.ts.net` (no trailing slash). `tailscale status --json` shows it as `Self.DNSName`.

Do not set `REQUIRE_AUTH=0`.

```sh
docker compose up -d --build
docker compose ps        # postgres and server should become healthy
```

## 3. Publish it

```sh
tailscale funnel --bg 8080
tailscale funnel status
```

The first run may print a link to enable Funnel for your tailnet. To stop publishing: `tailscale funnel reset`.

## 4. Invite people

```sh
docker compose exec server node --import tsx src/createGroup.ts "Friends"
```

Open `<your address>/join/<token>`, pick a name, then invite the others from inside the app.

## 5. Check it from a phone

Turn Wi-Fi off so you come in from outside, open the link, and start a game. Then:

```sh
docker compose logs web --tail 5
```

The first column should be your phone's public address, not `172.x`. If it is `172.x`, everyone shares one rate limit: stop and report it.

## Updating and backups

Games in progress come back after a restart; lobbies that have not started do not.

```sh
git pull && docker compose up -d --build
docker compose exec -T postgres pg_dump -U partygames partygames > backup-$(date +%F).sql
```

Points and accounts live in the `postgres_data` volume. `docker compose down` keeps it; `down -v` deletes it.
