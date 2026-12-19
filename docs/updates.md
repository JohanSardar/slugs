# Update a self-hosted Instance

`scripts/update` moves a Docker Compose Instance to the latest release on a channel you choose. It never runs on its own. Each update takes and verifies an encrypted backup first.

| Channel       | Follows                                                        |
| ------------- | -------------------------------------------------------------- |
| `stable`      | The newest tag `vX.Y.Z`                                        |
| `beta`        | The newest tag `vX.Y.Z-beta.N` or `vX.Y.Z`, whichever is later |
| `development` | The `main` branch                                              |

## Before you update

- Run from the Instance checkout with the private settings file exported: `export COMPOSE_ENV_FILES="$HOME/.rinkie-compose.env"`.
- Start the Instance with [encrypted backups](self-host.md#encrypted-live-backup) configured. The update stops if the running container cannot read the backup configuration.
- Commit or remove changes to tracked files. Untracked files stay.

## Check and apply

```sh
scripts/update check stable
scripts/update apply stable
```

`check` reads the selected channel from `origin`. Stable and Beta refresh a separate set of published tags under `refs/rinkie/releases/`. Local labels stay untouched, and withdrawn tags stop appearing as available releases. Development fetches the current `main` commit. Review the printed commit range before applying. The check leaves the checkout and running Instance unchanged.

`apply` then:

1. Creates `before-update-<commit>-<time>.rkb` with `scripts/backup.ts create --live` and verifies it.
2. Checks out the release commit.
3. Rebuilds and restarts with `docker compose up --build --wait`. Startup runs database migrations.

The archive stays in your backup storage under your retention settings.

To switch channels, run `apply` with the new channel. The update refuses a release that is not newer than the installed commit, for example from Development back to Stable. Wait for that channel to catch up or [roll back](#roll-back) to an earlier backup.

## Automatic updates

Rinkie does not update itself. To update on a schedule, add your own job on the host, for example a weekly cron entry:

```sh
0 4 * * 1 cd /srv/rinkie && COMPOSE_ENV_FILES=$HOME/.rinkie-compose.env scripts/update apply stable >>"$HOME/rinkie-update.log" 2>&1
```

Remove the entry to stop updating.

## Roll back

If the new version fails to start, `apply` checks out the earlier commit again and reads the applied migrations from the database. When the earlier version knows every applied migration, it starts the earlier version.

Otherwise the database is newer than the earlier code. Restore the backup with the earlier code:

1. Note the archive printed by `apply`. Stop the Instance with `docker compose stop`.
2. Follow [Recover an encrypted archive](self-host.md#recover-an-encrypted-archive) with the archive name. It restores into a new project and database. The original volumes stay until you delete them.

Restoring returns everything to the time of the backup, including messages and files changed since then.

## Release prerequisites

These must exist before the channels work for other people.

- Published `v*` tags on the public repository, starting with a first Stable release. No tags exist yet.
- Signed tags and a published release key, with signature checks in `scripts/update`. Updates trust `origin` today.
- Release notes for each tag, shown by `check`.
- A migration policy for each release, stating whether a code rollback is safe.
- Updates for the desktop app and `npm start`. Both run from a checkout or a package and have no update command yet.
- Update notices and controls in Settings.
