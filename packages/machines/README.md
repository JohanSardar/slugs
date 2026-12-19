# Machine bridge

TypeScript folder bridge for owner-selected directory access from Rinkie over loopback or private Tailscale HTTPS.

On a Mac with the Rinkie app, use [Share a folder from this Mac](../../docs/desktop-folders.md) in Connections, for the local Instance or a remote one. For a remote Instance the app runs `link.ts`, which dials out to the Instance and answers bridge requests in process with `bridgeHandler`. The manual route below remains for existing Machines and computers without the app.

The parent Rinkie Instance owns pairing token generation, credential storage, and scoping Machine grants to individual Rinks. This package provides only the loopback HTTP receiver (`startBridge`), the typed HTTP client (`machineList`, `machineRead`, `machineWrite`), and a CLI runner.

## Capabilities and boundaries

- **Folder capability only.** Supports listing directories, reading files, and writing files inside one owner-selected folder. No shell execution, no arbitrary process spawning.
- **Path containment and no symlinks.** Paths are relative to the selected folder (`""` or `"."` for the folder root on list). Absolute paths, `.` / `..` segments, backslashes, NUL bytes, duplicate `path` parameters, and symbolic links anywhere along the path are rejected. Directory listings return regular files and real subdirectories only; symlinks and special files are omitted. File reads and writes open with `O_NOFOLLOW` and verify `realpath` containment inside the canonical root folder.
- **Transport authorization.** Every route requires `Authorization: Bearer <token>`, verified in constant time via SHA-256 + `timingSafeEqual`. Unauthenticated requests receive `401 Unauthorized` without disclosing folder or route state.
- **No secret leakage.** Pairing tokens, request headers, and file bytes are never logged or forwarded to third parties. The client opens direct sockets (`agent: false`), never follows HTTP redirects (`3xx` is rejected), and requires `https:` for any non-loopback destination. Plain `http:` is permitted only for loopback (`127.0.0.1`, `localhost`, `::1`) and verified against resolved loopback IP addresses.

## Programmatic API

Import from `packages/machines/index.ts`:

```ts
import {
  startBridge,
  machineList,
  machineRead,
  machineWrite,
  type Machine,
} from './packages/machines/index.ts'
```

- `startBridge({ folder, token, port, checkRoot? })` binds strictly to `127.0.0.1` on `port` (`0` for an ephemeral port) and returns `{ url, close }`. The desktop supplies an optional identity check on the canonical root before each file or directory operation.
- `Machine`: `{ url: string, token: string }`. Base URLs may include a path prefix (for example `https://mac.tail1234.ts.net/bridge`).
- `machineList(machine, path, signal?)`: returns `Promise<{ name: string, directory: boolean }[]>`.
- `machineRead(machine, path, signal?)`: returns `Promise<Uint8Array>`.
- `machineWrite(machine, path, bytes, signal?)`: creates missing parent directories inside the selected folder and writes `bytes`.

## CLI runner

Run directly with Node (requires Node >= 24.12):

```bash
export RINKIE_MACHINE_FOLDER="/path/to/owner-selected-folder"
export RINKIE_MACHINE_TOKEN="$(node -e "console.log(crypto.randomBytes(32).toString('base64url'))")"
export RINKIE_MACHINE_PORT=9471
node packages/machines/cli.ts
```

Environment variables:

| Variable | Required | Description |
| --- | --- | --- |
| `RINKIE_MACHINE_FOLDER` | Yes | Existing non-symlink directory to expose |
| `RINKIE_MACHINE_TOKEN` | One of token/file | Printable ASCII pairing token with no whitespace |
| `RINKIE_MACHINE_TOKEN_FILE` | One of token/file | File containing the pairing token (trimmed); avoids exposing the token in environment listings |
| `RINKIE_MACHINE_PORT` | No | Loopback port (`0`–`65535`, default `9471`) |

To avoid storing the token in shell history or process environment, write it to a `0600` file and use `RINKIE_MACHINE_TOKEN_FILE`.

## Optional private deployment with Tailscale Serve

The bridge always binds to `127.0.0.1` only. To reach it privately from a Rinkie Instance on the same tailnet, expose the loopback port with Tailscale Serve (never Tailscale Funnel, which publishes to the public internet):

1. Generate a random pairing token and keep it secret:
   ```bash
   umask 077
   node -e "console.log(crypto.randomBytes(32).toString('base64url'))" > ~/.rinkie-machine-token
   ```
2. Start the loopback bridge on the Machine:
   ```bash
   RINKIE_MACHINE_FOLDER="$HOME/Documents/RinkieShared" \
   RINKIE_MACHINE_TOKEN_FILE="$HOME/.rinkie-machine-token" \
   RINKIE_MACHINE_PORT=9471 \
   node packages/machines/cli.ts
   ```
3. Publish it privately to your tailnet over Tailscale HTTPS (root or subpath):
   ```bash
   tailscale serve --bg --https=443 http://127.0.0.1:9471
   # Or under a subpath:
   # tailscale serve --bg --https=443 --set-path=/rinkie-bridge http://127.0.0.1:9471
   ```
4. Pair the Machine in Rinkie with the private `https://<machine>.<tailnet>.ts.net` URL (plus subpath if used) and the pairing token.

### Revocation and rotation

- **Immediate stop:** send `SIGINT`/`SIGTERM` to the bridge process and remove the Tailscale Serve mapping (`tailscale serve --https=443 off`), and revoke the Machine in Rinkie.
- **Token rotation:** replace the token file with a fresh random token and restart the bridge. Any caller holding the previous token immediately receives `401 Unauthorized`.

## Known limits

- Supports directory listing, whole-file read, and whole-file write only (no delete, rename, stat metadata, or byte-range streaming).
- Buffers the full file payload in memory per read/write request.
- Uses `lstat`, `realpath`, and `O_NOFOLLOW` to block symlinks and escapes; Node's standard `node:fs` API does not expose Linux `openat2(RESOLVE_BENEATH)`, so local host processes concurrently mutating parent directories remain outside kernel-atomic directory-fd enforcement.
- Pre-existing hard links created locally inside the selected folder cannot be distinguished from regular files by path inspection.
- Holds one active pairing token per bridge process; rotating a token requires restarting the bridge.
- Does not terminate TLS itself; private remote transport relies on Tailscale Serve or another local HTTPS reverse proxy.
