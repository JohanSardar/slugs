# Self-host Rinkie

Use a trusted host with Docker Engine 28+ and Compose 2.24+ (including Compose v5). Run these commands from the repository root with the lockfile and vendored Ghoul tarball present. Docker builds the web client and runs the TypeScript entry point `apps/start.ts` with Node 24. It migrates PostgreSQL and starts the API and worker. Both services run as non-root users.

## Guided installation

From the repository root on a new server, run `./scripts/self-host`. You need Bash, Docker access and OpenSSL. The installer asks how clients will reach this server. You can also select the route in the command.

| Command | Before you start |
| --- | --- |
| `./scripts/self-host local` | Open the browser on this computer. The app listens on host loopback. |
| `./scripts/self-host tailscale` | Install jq and Tailscale, join your network, enable MagicDNS and HTTPS, and leave Serve unconfigured on this host. Devices need a route to that tailnet. |
| `./scripts/self-host https rinkie.example.org` | Point the domain at the VPS and allow inbound TCP 80 and 443 for Caddy. This publishes the sign-in and pairing page to the Internet. |
| `./scripts/self-host proxy rinkie.example.org` | Configure your own proxy as described below. Use this for an existing Tailscale Serve setup too. |

The installer generates a private database password, writes `~/.rinkie-compose.env`, creates the Compose project `rinkie` and starts services with Docker’s `unless-stopped` restart policy. Keep this file and the volumes together. The guided path leaves existing settings and project volumes alone. For other project names, custom ports or nonstandard URLs, use manual setup below. Check the hostname and certificate from the client before pairing. Starting the containers cannot establish that public DNS or a private network is configured correctly.

Open the address in your browser or enter it in the desktop app. If `qrencode` is installed the remote modes print a QR for the address only. Retrieve the single-use code separately. Anyone with an unused code can pair. In a private terminal, from the checkout, run

```sh
export COMPOSE_ENV_FILES="$HOME/.rinkie-compose.env"
docker compose exec -T rinkie sh -c 'cat "$RINKIE_HOME/pairing.txt"'
```

For another device, create a new code in Settings → Devices. If setup was interrupted, use the existing file with `docker compose up --build --wait`. Resume Tailscale Serve separately if necessary. Keep all selected files in `COMPOSE_FILE` when adding other overlays, including `compose.server.yaml` and, where used, `compose.https.yaml`.

## Start and pair manually

For a **new** Instance, run this command from the project root with OpenSSL available and no exported database password. It creates a private file outside the checkout, builds Rinkie and waits for the API. It refuses to replace an existing file.

```sh
export COMPOSE_ENV_FILES="$HOME/.rinkie-compose.env" && (
  set -euC
  umask 077
  password=$(openssl rand -hex 32)
  printf 'RINKIE_DB_PASSWORD=%s\n' "$password" > "$COMPOSE_ENV_FILES"
  docker compose up --build --wait
)
```

For an **existing Instance** or an interrupted build, use your original file path and Compose project name. Review the [provider settings](#optional-provider-settings) before upgrading. Keep the database password unchanged.

```sh
export COMPOSE_ENV_FILES="$HOME/.rinkie-compose.env"
docker compose up --build --wait
```

Read the pairing code in a private terminal.

```sh
docker compose exec -T rinkie sh -c 'cat "$RINKIE_HOME/pairing.txt"'
```

Open <http://127.0.0.1:7465> on the host and paste the single-use code. Keep it private. For another device use Settings → Devices or run `docker compose exec -T rinkie node scripts/pair.ts Phone`. Each device gets its own session. Revoke lost devices in Settings.

In a new shell, repeat the export before running Compose commands. Use `docker compose ps` and `curl -f http://127.0.0.1:7465/health` to check startup. The database has no published port. Only the web/API port is published on host loopback. Protect Docker access because administrators can inspect container environments and volumes.

## Reach a remote Instance

On the server, add the exact browser origin, for example `RINKIE_ORIGIN=https://rinkie.example.ts.net`, to the private configuration file and rerun `docker compose up --wait`. Use the actual HTTPS hostname and include a nonstandard port if applicable.

With Tailscale and HTTPS enabled on the tailnet, run `tailscale serve --bg http://127.0.0.1:7465` on the host. Check the URL with `tailscale serve status`, restrict access with tailnet policy, and pair at that HTTPS URL. Keep Funnel off. Alternatively, terminate HTTPS at a trusted reverse proxy on the same host. Forward the site root to `http://127.0.0.1:7465`, preserve Host and Origin, and disable buffering for the event stream at `/api/events`. Avoid logging cookies, authorization headers or request bodies. A mismatched address returns HTTP 403.

## Optional provider settings

Start in **Models** to enter a key, use a supported sign-in or connect a local model. For a remote Instance, prefer a device code when available. Browser callbacks to localhost may point at the wrong machine. Rinkie needs no central account or telemetry. Use trusted endpoints and HTTPS across networks. Providers receive the data sent to them.

To configure both the API and worker, edit the private file **where the Instance runs**. Use only trusted settings you chose. Keep it outside the checkout and owner-only (`0600`). Write one `NAME=value` per line. Use single quotes around literal values containing `$`, `#` or spaces. Exported settings override the file, even when empty. Keep secrets out of URLs, command history and logs.

- **Compose** uses the same private file as above. Apply edits with `docker compose up --wait`. The [base stack](../compose.yaml) now forwards local model and connector settings by name. Check for previously unused values before upgrading. Use `docker compose config --quiet` for validation because plain `config` prints secrets.
- **Local desktop and `npm start`** read `~/.config/rinkie/sandboxes.env`, including when launched from Finder. To create it if needed, run `(umask 077 && mkdir -p "$HOME/.config/rinkie" && touch "$HOME/.config/rinkie/sandboxes.env")`. Quit and reopen Rinkie after edits. The desktop chooses its address, home and Pi setting before the file loads. Leave those out. A desktop connected to a server uses that server’s providers.

### Optional Rinkie account service

Compose forwards `RINKIE_ACCOUNT_URL`, `RINKIE_ACCOUNT_KEY` and `RINKIE_INSTANCE_NAME` from the private settings. Check for existing values before upgrading. Use the dedicated Rinkie project URL and **publishable** key only. Clients receive both. Never supply a service role key. The optional name identifies this server to its owner. Leave the account URL and key unset to keep standalone pairing. See [account ownership](ownership.md) for the deployment requirements.

### MCP apps that need operator registration

For an app such as HubSpot, register the exact callback at your public Instance address, for example `https://rinkie.example.org/oauth/callback`. See [Connect apps](connectors.md) for provider requirements.

For Compose, create a separate, owner-only file outside the checkout with just the MCP settings. Give each app its own variable names. Replace the example values locally and omit the secret for a public client.

```dotenv
RINKIE_MCP_HUBSPOT_CLIENT_ID='your-client-id'
RINKIE_MCP_HUBSPOT_CLIENT_SECRET='your-client-secret'
```

In `~/.rinkie-compose.env`, set `RINKIE_MCP_ENV_FILE` to the absolute path of that file. Append `:compose.mcp.yaml` to the existing `COMPOSE_FILE` value, preserving all other overlays. If there is no such entry, add `COMPOSE_FILE=compose.yaml:compose.mcp.yaml`. Run `docker compose up --wait` with the same `COMPOSE_ENV_FILES` as before. The overlay supplies the settings to Rinkie only. The registration notice in Connections should clear after you reload. Complete provider consent separately.

### Local models and connections

- **Local model** — Set both `RINKIE_LOCAL_BASE_URL` (including the API prefix such as `/v1`) and `RINKIE_LOCAL_MODEL`. Optionally supply `RINKIE_LOCAL_API_KEY` and `RINKIE_LOCAL_CONTEXT_WINDOW`. Use an address reachable from the Instance. Inside Compose, loopback points to the container. If switching from a form-saved endpoint, select the Instance model again for the Rink. A saved key override stays active until you choose **Use Instance settings**. Send a message to verify access. See [model authentication](../packages/models/README.md).
- **Connector sign-in** — Set `RINKIE_<SERVICE>_CLIENT_ID`, `RINKIE_<SERVICE>_CLIENT_SECRET` and your chosen `RINKIE_<SERVICE>_SCOPES` for `GOOGLE`, `GITHUB`, `MICROSOFT` or `SLACK`. Register the exact browser origin plus `/oauth/callback`. Omit scopes to leave new sign-ins disabled. For GitHub Apps, an explicit `RINKIE_GITHUB_SCOPES=` enables sign-in without requesting a scope. See [provider setup and scopes](../packages/connectors/README.md#sign-in-with-oauth).
- **Private endpoints** — Set `RINKIE_LOCAL_WEBDAV_URLS` or `RINKIE_LOCAL_MCP_URLS` to comma-separated exact trusted URLs. Include the trailing slash on WebDAV collections. Add each account in **Connections**.

### Computers

Use only the account you intend for this Instance. On Compose, add the matching `COMPOSE_FILE` line to your private file alongside the settings for that provider. The base stack leaves both SDKs’ variables out. On desktop, use the same provider variables without `COMPOSE_FILE`.

| Provider | Compose selection | Settings |
| --- | --- | --- |
| [E2B](../compose.e2b.yaml) | `COMPOSE_FILE=compose.yaml:compose.e2b.yaml` | `E2B_API_KEY`. Set `RINKIE_E2B_DESKTOP=1` for a desktop on new E2B Computers. |
| [Daytona](../compose.daytona.yaml) | `COMPOSE_FILE=compose.yaml:compose.daytona.yaml` | `DAYTONA_API_KEY` or both `DAYTONA_JWT_TOKEN` and `DAYTONA_ORGANIZATION_ID`. |

For both, use `COMPOSE_FILE=compose.yaml:compose.e2b.yaml:compose.daytona.yaml`. If you already use overlays, append the selected filenames to the existing list. Check for exported SDK keys and endpoint overrides in the launching shell. Each selected overlay also passes that SDK’s custom endpoint settings. Configured credentials do not prove service access.

A Docker Computer requires the Docker CLI on the Instance’s PATH and a reachable engine. The supplied Compose image has neither the CLI nor a host socket mount. The stack also mounts no host Pi credentials or home directory and starts no model server.

## Stop, back up and recover

`docker compose stop` signals the supervisor to shut down the API and worker before PostgreSQL stops. Use `docker compose up --wait` to resume. `docker compose down` retains named volumes. Adding `-v` deletes them.

Keep the private settings file separately from the archive. If your Instance uses its generated `vault.key`, keep that key and leave the vault overlay out. A different key prevents opening saved accounts.

For an externally managed [vault key](../packages/access/README.md), supply the original `RINKIE_VAULT_KEY` at restore and startup. On Compose, select [compose.vault.yaml](../compose.vault.yaml) with `COMPOSE_FILE=compose.yaml:compose.vault.yaml` or append `:compose.vault.yaml` to your existing list. The base stack leaves this override unset.

Shell exports override your private file. In the commands below, replace `compose.yaml` in each `COMPOSE_FILE` value with your usual selection. For example, with E2B and an external vault use `compose.yaml:compose.e2b.yaml:compose.vault.yaml:compose.backup.yaml` during backup or restore. Leave off only `:compose.backup.yaml` when starting the recovered Instance.

### Encrypted live backup

Use the [backup guide](backup.md) to generate an independent recovery key and choose a schedule and retention policy. The optional [Compose overlay](../compose.backup.yaml) mounts a directory with `config.json` and its recovery key read-only at `/run/rinkie-backup`. The separate archive directory is writable at `/archives`. On a Linux Docker host, give both directories to the container user (UID 1000), set the directories to mode `0700` and set the two settings files to `0600`. Keep a second copy of the key in a different secure location.

In the configuration, use `"directory": "/archives"` and a relative `keyFile` such as `"recovery.key"`, or configure S3 as described in the guide. Include your chosen `schedule` to run automatic backups. Nothing is deleted unless you specify retention. Keep the original Compose project name, set both paths to existing private directories on the Docker host and use the overlay for subsequent starts.

```sh
export RINKIE_BACKUP_SETTINGS=/srv/rinkie/private
export RINKIE_BACKUP_ARCHIVES=/mnt/encrypted/rinkie
export COMPOSE_FILE=compose.yaml:compose.backup.yaml
docker compose up --build --wait
docker compose logs rinkie
config=/run/rinkie-backup/config.json
docker compose exec -T rinkie node scripts/backup.ts create before-update.rkb --live --config "$config"
docker compose exec -T rinkie node scripts/backup.ts verify before-update.rkb --config "$config"
```

For a manual-only deployment use the overlay only on the one-off `docker compose run --rm -T --no-deps rinkie node scripts/backup.ts` commands while the original service runs with the base file. The CLI runs against the same database and home. Inspect logs after enabling a schedule. A backup configuration error leaves the API and worker available.

### Recover an encrypted archive

Rehearse on an isolated host with a new project name, an empty PostgreSQL database and a fresh volume. Keep the original offline during cutover. Restoring the Instance restores device access, pending work and schedules as of the backup. Isolate external connectivity until you are ready for those actions to resume. Use a matching release and supply any externally managed vault key separately.

Keep the backup paths, `config` and the private environment file from above. The one-off container below points the restore command at the new project's database and creates a fresh subdirectory inside the new volume. It refuses a populated database or existing destination. Keep the new project name and `RINKIE_CONTAINER_HOME` in your private environment configuration if you adopt the recovered Instance.

```sh
export COMPOSE_PROJECT_NAME=rinkie-recovery
export RINKIE_CONTAINER_HOME=/home/node/.rinkie/restored
export COMPOSE_FILE=compose.yaml:compose.backup.yaml
docker compose build rinkie
docker compose up --wait db
docker compose run --rm -T --no-deps rinkie sh -ec '
  export RINKIE_RESTORE_DATABASE_URL="$DATABASE_URL"
  unset DATABASE_URL
  node scripts/backup.ts restore before-update.rkb "$RINKIE_HOME" --external --config /run/rinkie-backup/config.json
'
export COMPOSE_FILE=compose.yaml
docker compose up --wait
```

Check `accountIssues`, a known file version, a saved conversation and connected models. Revoke any device that should no longer have access. Enable a new backup series for this Instance when ready.

### Offline database and volume copy

For a separate administrator-managed backup, capture both PostgreSQL and the entire Instance volume. Use a new directory on encrypted storage. These commands produce **unencrypted** files. Store the private configuration separately, protect backups with independent encryption and keep the matching source revision. External services, linked Machines and remote Computer disks require separate backups.

```sh
umask 077
backup=$(mktemp -d /path/to/encrypted-storage/rinkie.XXXXXXXX)
docker compose stop rinkie
docker compose exec -T db pg_dump -U rinkie -Fc rinkie > "$backup/db.dump"
docker compose run --rm -T --no-deps rinkie tar -C /home/node/.rinkie -cf - . > "$backup/instance.tar"
docker compose up --wait
```

Check each command succeeds. Before upgrading, rehearse recovery with a trusted backup in a fresh project on an isolated host. Keep the original offline during cutover. Restored sessions, pending work and scheduled actions can become active again. Set `backup` to the restored directory and export `COMPOSE_ENV_FILES` as above.

```sh
export COMPOSE_PROJECT_NAME=rinkie-recovery
docker compose build rinkie
docker compose up --wait db
docker compose exec -T db pg_restore -U rinkie -d rinkie --exit-on-error < "$backup/db.dump"
docker compose run --rm -T --no-deps rinkie tar -C /home/node/.rinkie -xf - < "$backup/instance.tar"
docker compose up --wait
```

Check a saved conversation, download a known file and verify model connections. Reauthenticate expired grants and review device access, including revocations made after the backup. Keep using the recovered project name if you switch to it.

## Maintaining the installation

For a Git checkout, see [self-hosted updates](updates.md) for checking a channel, applying an update with a verified backup, and recovering when a migration prevents code rollback. Preserve the guided install’s Compose overlays when enabling backups. For example, an HTTPS server with local archives uses `COMPOSE_FILE=compose.yaml:compose.server.yaml:compose.https.yaml:compose.backup.yaml` together with the two backup directories described above. A manual-only backup configuration needs no schedule.

See [extensions](extensions.md) to preview, install and remove skills and Rink templates on a running server.
