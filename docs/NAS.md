# Running on the NAS

The NAS pulls ready-made images and publishes the game with a [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/): no clone, build, domain or router changes. Cloudflare offers no uptime guarantee for quick tunnels.

## 1. Create the project

Both `CHANGE-ME` placeholders in [deploy/nas-compose.yaml](../deploy/nas-compose.yaml) need the same random password of letters and digits only (it is embedded in `DATABASE_URL`). Put the password only into your copied file (or in the Docker app), never into the repo file. Postgres reads it only on first start, so it cannot be changed this way afterwards.

**Over SSH:**

Connect with `ssh <user>@<nas>`. The SSH user has no home folder and Docker needs `sudo`, so pick a full (absolute) path for `<project-folder>`, create it, and make it writable for `<user>`:

```sh
sudo mkdir -p <project-folder>
sudo chown <user> <project-folder>
```

On your PC (from the repo root), for a **first install only** (running this again makes a new password Postgres will not accept), generate the password, save it in a password manager, replace both `CHANGE-ME` settings, and copy the file over with `scp -O`:

```sh
PASS=$(openssl rand -hex 32)
echo "$PASS"
sed "s/: CHANGE-ME$/: $PASS/; s/:CHANGE-ME@/:$PASS@/" deploy/nas-compose.yaml > /tmp/nas-compose.yaml
scp -O /tmp/nas-compose.yaml <user>@<nas>:<project-folder>/nas-compose.yaml
rm /tmp/nas-compose.yaml
```

**In the Docker app:**

Create a project (compose) named `party-games`, paste [deploy/nas-compose.yaml](../deploy/nas-compose.yaml), generate a password on your PC with `openssl rand -hex 32`, and replace `CHANGE-ME` in both places.

## 2. Start it

- **Over SSH**, from `<project-folder>`:
  ```sh
  sudo docker compose -f nas-compose.yaml up -d
  sudo docker compose -f nas-compose.yaml ps
  ```
- **In the Docker app:** start the project.

All four containers should be running; `postgres` and `server` should show healthy.

## 3. Get the address

- **Over SSH**, from `<project-folder>`:
  ```sh
  sudo docker compose -f nas-compose.yaml logs tunnel
  ```
  To stop publishing, stop that container:
  ```sh
  sudo docker compose -f nas-compose.yaml stop tunnel
  ```
- **In the Docker app:** open the logs of the `tunnel` container. Stop that container to stop publishing.

Find the `https://….trycloudflare.com` line in the logs. **The address changes whenever the tunnel restarts**, including a NAS reboot. Send friends the new link.

## 4. Invite people

Send them the address. They type a display name and create a room, or open a room's invite link to join it. There are no accounts, and anyone who has the address can play.

## 5. Check it from a phone

Turn Wi-Fi off so you come in from outside, open the link, and start a game. Then look at the last lines of the `web` container's logs (in the Docker app, or `sudo docker compose -f nas-compose.yaml logs --tail 20 web` from `<project-folder>`). The first column should be your phone's public address, not `172.x`. If it is `172.x`, everyone shares one rate limit: stop and report it.

## Updating

Only update after the PC smoke test passes and the owner has done manual QA (see [RELEASING.md](RELEASING.md)).

**Over SSH**, from `<project-folder>`:

```sh
sudo docker compose -f nas-compose.yaml pull
sudo docker compose -f nas-compose.yaml up -d
```

This leaves `tunnel` running, so the address stays.

**In the Docker app:** pull the new images and recreate `server` and `web`, leaving `tunnel` running to keep the address.

Games in progress and open lobbies come back after a restart. The images follow the `develop` branch until there is a release; then change `${TAG:-develop}` to the version tag (see [RELEASING.md](RELEASING.md)).

## Updating nas-compose.yaml

If `deploy/nas-compose.yaml` itself changed, keep the old password (Postgres reads it only on first start). If the `tunnel` service changed (for example, a `cloudflared` version bump), recreating it changes the public address.

**Over SSH:**

If `<project-folder>` is not writable by `<user>`, run the `sudo chown` command from section 1 first.

1. On the NAS in `<project-folder>`, back up the current file:
   ```sh
   cp nas-compose.yaml nas-compose.yaml.bak
   ```
2. On your PC (from the repo root), copy the new file beside it:
   ```sh
   scp -O deploy/nas-compose.yaml <user>@<nas>:<project-folder>/nas-compose.yaml.new
   ```
3. On the NAS in `<project-folder>`, read your existing password, put it into the new file, and check the diff:
   ```sh
   grep POSTGRES_PASSWORD nas-compose.yaml
   sed -i 's/: CHANGE-ME$/: <password>/; s/:CHANGE-ME@/:<password>@/' nas-compose.yaml.new
   diff -u nas-compose.yaml nas-compose.yaml.new
   ```
   The diff should show only the repo's changes, so put back any local edit (such as `TAG`) it would drop.
4. Move the new file into place and run the update commands from `<project-folder>`:
   ```sh
   mv nas-compose.yaml.new nas-compose.yaml
   sudo docker compose -f nas-compose.yaml pull
   sudo docker compose -f nas-compose.yaml up -d
   ```

**In the Docker app:** paste the new [deploy/nas-compose.yaml](../deploy/nas-compose.yaml), keep your existing password in both places (and any local edits such as `TAG`), and redeploy.

## Logs after a session

Over SSH, from `<project-folder>`, read the previous and current server logs:

```sh
sudo docker compose -f nas-compose.yaml exec server sh -c 'cat /app/logs/server.log.1 2>/dev/null; cat /app/logs/server.log'
```

If the server is down, use a one-off container instead:

```sh
sudo docker compose -f nas-compose.yaml run --rm --no-deps server sh -c 'cat /app/logs/server.log.1 2>/dev/null; cat /app/logs/server.log'
```

**In the Docker app:** run the `cat` command inside the quotes in the `server` container's terminal.

The previous file exists only after rotation. Timestamps are UTC. Server logs use up to two 10 MiB files (about 20 MiB in total) and survive container updates; web, tunnel, and postgres only retain Docker's capped log buffer (three 10 MB files per container). `docker compose down -v` deletes the logs and the database.

## Operator view

See [RUNNING.md](RUNNING.md#operator-view) for what it shows. To turn it on, update `nas-compose.yaml` (below), replace `${OPS_PASSWORD:-}` with a password of 16 or more letters and digits (not the Postgres one), and run `up -d`. From your PC, forward the port and open `http://127.0.0.1:3002`:

```sh
ssh -N -L 3002:127.0.0.1:3002 <user>@<nas>
```

If the NAS refuses the forward, SSH port forwarding is turned off in its settings. Never publish port 3002 any other way.

## Backups

Games in progress are saved in the `party-games_postgres_data` volume. To back up over SSH, run from `<project-folder>` (the redirect runs as `<user>`, who has no home folder):

```sh
sudo docker exec party-games-postgres-1 pg_dump -U partygames partygames > backup-$(date +%F).sql
```
