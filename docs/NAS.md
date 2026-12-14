# Running on the NAS

Docker Compose on the NAS, published with a Cloudflare quick tunnel. Kubernetes is not needed for this.

## 1. Before you start

Run over SSH on the NAS. It needs `git` and Docker Compose v2. If Docker says "permission denied", put `sudo` in front of every `docker` command below. Clone onto a data volume (for example under `/volume1`), not the system disk.

## 2. Get the app

```sh
git clone https://github.com/Haiethan1/party-games.git
cd party-games
git switch develop       # main has no release yet
cp .env.example .env
```

Edit `.env` and set `POSTGRES_PASSWORD` to a long random value, for example from `openssl rand -hex 24`. Leave `ALLOWED_ORIGINS` alone: the page and server share an address. Do not set `REQUIRE_AUTH=0`.

## 3. Publish it

A [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) gives a public address with no account, domain or router changes. Cloudflare offers no uptime guarantee for it.

```sh
docker compose --profile tunnel up -d --build
docker compose --profile tunnel ps                       # postgres and server should become healthy
docker compose --profile tunnel logs tunnel | grep trycloudflare.com
```

To stop publishing: `docker compose --profile tunnel stop tunnel`.

**The address changes whenever the tunnel restarts**, including a NAS reboot. Logins are saved per address, so everyone is then logged out and needs a new invite (step 4). Rejoining makes a new account: the leaderboard keeps the old account's points, but the new one starts at zero. Updating the app (below) leaves the tunnel running. A fixed address avoids all this: use a domain with a named tunnel, or [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) (`tailscale funnel --bg 8080`).

## 4. Invite people

```sh
docker compose exec server node --import tsx src/createGroup.ts "Friends"
```

Open `<your address>/join/<token>`, pick a name, then invite the others from inside the app. Run the same command, with the same group name, to get a new invite later.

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
