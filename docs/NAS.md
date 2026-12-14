# Running on the NAS

The NAS pulls ready-made images and publishes the game with a [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/): no clone, build, domain or router changes. Cloudflare offers no uptime guarantee for quick tunnels.

## 1. Create the project

In the NAS Docker app, create a project (compose) named `party-games` and paste [deploy/nas-compose.yaml](../deploy/nas-compose.yaml). Replace `CHANGE-ME` in **both** places with the same long random password of letters and digits. It cannot be changed this way after the first start.

## 2. Start it

Start the project. All four containers should be running; `postgres` and `server` should show healthy.

## 3. Get the address

Open the logs of the `tunnel` container and find the `https://….trycloudflare.com` line. Stop that container to stop publishing.

**The address changes whenever the tunnel restarts**, including a NAS reboot. Send friends the new link; they log in with the same username and password and keep their points. An invite link made with the old address still works if you swap in the new address.

## 4. Invite people

Open a terminal in the `server` container and run:

```sh
node --import tsx src/createGroup.ts "Friends"
```

Open `<your address>/join/<token>`, pick a username and password, then invite the others from inside the app. Run the same command, with the same group name, to get a new invite later.

If someone forgets their password, this prints a temporary one for them to change in the app:

```sh
node --import tsx src/resetPassword.ts "Username"
```

## 5. Check it from a phone

Turn Wi-Fi off so you come in from outside, open the link, and start a game. Then look at the last lines of the `web` container's logs. The first column should be your phone's public address, not `172.x`. If it is `172.x`, everyone shares one rate limit: stop and report it.

## Updating and backups

To update, pull the new images in the Docker app (or `sudo docker compose -p party-games pull`) and recreate `server` and `web`. Leave `tunnel` running to keep the address. Games in progress come back after a restart; lobbies that have not started do not.

The images follow the `develop` branch until there is a release; then change `${TAG:-develop}` to `latest`.

Points and accounts live in the `party-games_postgres_data` volume; deleting it deletes them. To back up over SSH:

```sh
sudo docker exec party-games-postgres-1 pg_dump -U partygames partygames > backup-$(date +%F).sql
```
