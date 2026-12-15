# Running on the NAS

The NAS pulls ready-made images and publishes the game with a [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/): no clone, build, domain or router changes. Cloudflare offers no uptime guarantee for quick tunnels.

## 1. Create the project

In the NAS Docker app, create a project (compose) named `party-games` and paste [deploy/nas-compose.yaml](../deploy/nas-compose.yaml). Replace `CHANGE-ME` in **both** places with the same long random password of letters and digits. It cannot be changed this way after the first start.

## 2. Start it

Start the project. All four containers should be running; `postgres` and `server` should show healthy.

## 3. Get the address

Open the logs of the `tunnel` container and find the `https://….trycloudflare.com` line. Stop that container to stop publishing.

**The address changes whenever the tunnel restarts**, including a NAS reboot. Send friends the new link.

## 4. Invite people

Send them the address. They type a display name and create a room, or open a room's invite link to join it. There are no accounts, and anyone who has the address can play.

## 5. Check it from a phone

Turn Wi-Fi off so you come in from outside, open the link, and start a game. Then look at the last lines of the `web` container's logs. The first column should be your phone's public address, not `172.x`. If it is `172.x`, everyone shares one rate limit: stop and report it.

## Updating and backups

To update, pull the new images in the Docker app (or `sudo docker compose -p party-games pull`) and recreate `server` and `web`. Leave `tunnel` running to keep the address. Games in progress come back after a restart; lobbies that have not started do not.

The images follow the `develop` branch until there is a release; then change `${TAG:-develop}` to `latest`.

Games in progress are saved in the `party-games_postgres_data` volume. To back up over SSH:

```sh
sudo docker exec party-games-postgres-1 pg_dump -U partygames partygames > backup-$(date +%F).sql
```
