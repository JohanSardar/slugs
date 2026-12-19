# Run Rinkie on a server

Any Linux box with Docker Engine 28+ and Compose 2.24+ can run an always-on Instance. Routines and background work keep going when your laptop is closed. Your Mac, phone and browser are windows into it.

## Install

```sh
git clone https://github.com/JohanSardar/slugs rinkie && cd rinkie
docker compose up -d --build
docker compose exec rinkie cat /home/node/.rinkie/pairing.txt
```

This builds one image and starts one container with PostgreSQL inside it. Data lives on the `rinkie` Docker volume. The container restarts after a crash or reboot. It listens on the server's loopback only (`127.0.0.1:7465`), so nothing is open to the Internet. (A published Docker port would skip the host firewall, so don't change that binding.)

The last command prints a single-use pairing code. Anyone holding an unused code can pair, so keep it private. For another device, use Settings → Devices or `docker compose exec rinkie node scripts/pair.ts Phone`. Each device gets its own session. Revoke lost ones in Settings.

## Reach it from your devices

Pick one. Both keep the port private.

**SSH tunnel.** Nothing to install. On your computer:

```sh
ssh -N -L 7465:127.0.0.1:7465 you@your-server
```

Open <http://127.0.0.1:7465>, or enter that address in the desktop app, and paste the pairing code. If something on your computer already uses port 7465 (such as a local Rinkie), forward another port, for example `-L 17465:127.0.0.1:7465`, add `RINKIE_ORIGIN=http://127.0.0.1:17465` to the server's `.env`, run `docker compose up -d` and open that address.

**Tailscale.** Gives every device on your tailnet an HTTPS address, including your phone. Install Tailscale on the server, sign in, and enable MagicDNS and HTTPS in the admin console. Then:

```sh
echo 'RINKIE_ORIGIN=https://your-server.your-tailnet.ts.net' >> .env
docker compose up -d
tailscale serve --bg 7465
```

Open that address anywhere on your tailnet. Keep Funnel off, because Funnel puts the pairing page on the public Internet. A reverse proxy you already run works the same way: forward to `http://127.0.0.1:7465`, keep the Host header, don't buffer `/api/events`, and set `RINKIE_ORIGIN` to the exact public address. A mismatched address gets HTTP 403.

## Settings

Add a model in Settings → Models. Everything else is optional. Put `NAME=value` lines in a private `.env` file next to `compose.yaml` and run `docker compose up -d`. It is passed to the container as-is and is git-ignored. Examples: `RINKIE_LOCAL_BASE_URL` and `RINKIE_LOCAL_MODEL` for your own model server, `E2B_API_KEY` or `DAYTONA_API_KEY` for the Instance's computer, `RINKIE_GOOGLE_CLIENT_ID` and `RINKIE_GOOGLE_CLIENT_SECRET` for app sign-in. See [model authentication](../packages/models/README.md) and [Connect apps](connectors.md). Treat the server's Docker access as access to all of it.

## Operate

```sh
docker compose logs -f rinkie              # watch it
docker compose exec rinkie node scripts/pair.ts Laptop   # new pairing code
git pull && docker compose up -d --build   # update; migrations run on start
docker compose stop                        # stop; data stays
docker compose down -v                     # remove everything, including the data
```

To copy the data, run `docker compose stop`, then archive the `rinkie` volume (for example `docker run --rm -v rinkie_rinkie:/d -v "$PWD":/b alpine tar czf /b/rinkie.tgz -C /d .`) and start again. Keep that file private: it holds your database and keys.
