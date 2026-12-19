# Back up and recover Rinkie

Run these commands from the checkout as the Instance owner on Node 24.12 or later.
Keep the matching Rinkie release, its database migrations and the external configuration.
Use a dedicated PostgreSQL database and the matching `RINKIE_HOME`.

**Rules this adds**

- The [owner’s installation plan](plan.md#installation-ownership-and-distribution)
  calls for manual and configurable automatic encrypted backups. Only the operator
  supplies a destination, schedule and optional keep count. There is no default
  cadence or automatic deletion. Automatic backups use the Routine calendar.
  Across clock changes, daily jobs run once during a repeated hour and move
  forward by the gap for a skipped time. Hourly schedules keep both hours.
- Recovery writes a new home and, for external PostgreSQL, requires a new empty
  database. This follows the request to leave existing Instances intact.
  The owner's migration plan also calls for identifying accounts that need
  to sign in again. Live restore reports locally detectable problems without
  contacting external providers.
- An individual Rink is an independent copy. The operator explicitly chooses
  memory, temporary chats and Routine activation. The copy carries no account
  credentials, grants, shared conversations or pending work. These boundaries
  follow the owner’s selective transfer and privacy decisions and the requested
  copy workflow. Full recovery preserves those records.

## Make a private recovery key

Use a separate owner-only regular file with 64 random hexadecimal characters.
This example creates it once and refuses to replace an existing file.

```sh
umask 077
key="$HOME/rinkie-recovery.key"
node -e "require('node:fs').writeFileSync(process.argv[1], require('node:crypto').randomBytes(32).toString('hex'), {flag:'wx', mode:0o600})" "$key"
```

Keep a secure second copy of the key apart from the archives. Losing it makes the
backups unreadable. Anyone with the key and an archive can recover its contents,
including saved credentials in a full backup. Keep the key and backup configuration
outside the Instance home, with file mode `0600` and no links.

## Take a manual backup

Set `RINKIE_HOME` if different from `~/.rinkie`. With embedded PostgreSQL, the
command discovers the running server from its data directory. For an external
database, use the same private `DATABASE_URL` as the service. Keep secrets out
of command arguments. Choose a new filename on a private POSIX filesystem that
supports hard links and directory sync. A mounted external drive or network
volume can also work. If the system cannot confirm publication, the archive
may already be present. Verify it before relying on it. Automatic pruning
does not run after a failed write.

```sh
archive="$HOME/before-update.rkb"
node scripts/backup.ts create "$archive" --live --key-file "$key"
node scripts/backup.ts verify "$archive" --key-file "$key"
```

A live archive contains a repeatable-read snapshot of Rinkie’s public-schema
tables, identity sequences and applied migrations. It includes all committed
Library versions, local keys, pairing data, SQLite credential snapshots and
other regular home files. The running database directory, transient sockets
and unpublished Library objects stay out of this logical backup. Chat and
Library writes can continue. A changed credential store or other concurrent
home edit can cancel publication. Retry when those files are stable.

To make a physical copy instead, stop the embedded Instance cleanly, unset
`DATABASE_URL` and omit `--live`. Keep it stopped through completion. This
format contains the entire home including embedded PostgreSQL 18 and requires
the same platform. Existing stopped-home archives still work. After a database
crash, restart and stop cleanly before creating a physical backup. Leave
PostgreSQL lock files in place.

Both formats use compressed, authenticated AES-256-GCM records with a new
derived key per archive. Creation verifies the staged archive before publishing.
Verification reads the entire archive, checks record order, paths, sizes and
the authenticated end, and matches live Library bytes against version hashes.
Verification cannot determine whether the original data was correct. Rehearse
a restore before relying on an archive.

## Configure storage and scheduling

Pass `--config FILE` instead of `--key-file KEY`. Paths in this private JSON file
are relative to the file itself unless absolute. Create the destination directory
first. Use a single filename in commands with configured storage.

```json
{
  "keyFile": "./rinkie-recovery.key",
  "directory": "/mnt/backup/rinkie"
}
```

For S3-compatible storage, replace `directory` with `s3`. Use an existing bucket,
a dedicated prefix and credentials scoped to those objects. Only credentials
provided in the file are used. The CLI ignores shared AWS profile files
and disables instance metadata lookup. A session credential can also include
`sessionToken`. The example values are placeholders.

```json
{
  "keyFile": "./rinkie-recovery.key",
  "s3": {
    "endpoint": "https://storage.example.org",
    "region": "us-east-1",
    "bucket": "my-private-bucket",
    "prefix": "rinkie/home",
    "credentials": {
      "accessKeyId": "REPLACE_ME",
      "secretAccessKey": "REPLACE_ME"
    }
  }
}
```

Use HTTPS across networks. Loopback also accepts HTTP. Path-style addressing
is enabled unless `forcePathStyle` is false. The service must support conditional
creation for single and multipart writes, reads and multipart abort. Listing
and scheduled retention require bucket listing. Retention also needs conditional
delete. Rinkie sends encrypted bytes, object names, sizes and request metadata
to the endpoint. It downloads each upload again to compare it with the verified
local ciphertext. Allow temporary space for both copies. If an upload is
interrupted, check the bucket for unfinished multipart transfers before retrying.
A hard stop can leave parts on the service. A failed read-back can leave an
unverified object. Use a new name and keep the last known good backup.

```sh
config="$HOME/rinkie-backup.json"
node scripts/backup.ts create before-update.rkb --live --config "$config"
node scripts/backup.ts list --config "$config"
node scripts/backup.ts verify before-update.rkb --config "$config"
```

For automatic live backups, add a `schedule` object beside `keyFile` in either
configuration. Choose a stable, distinct series for this Instance. For example,
an operator choosing 08:00 every morning in Chicago could use this file.

```json
{
  "keyFile": "./rinkie-recovery.key",
  "directory": "/mnt/backup/rinkie",
  "schedule": {
    "series": "orchard-server",
    "cron": "0 8 * * *",
    "timeZone": "America/Chicago"
  }
}
```

Set `RINKIE_BACKUP_CONFIG` to the private configuration path before starting
Rinkie. The supervisor launches the backup process after the Instance is ready.
Alternatively, run the following command with the same home and database
configuration as Rinkie. Use one scheduler per series. Restart it after
changing the file.

```sh
node scripts/backup.ts automatic --config "$config"
```

The process logs the next UTC due time and each result. It computes the next
future occurrence at startup and after each attempt. Runs do not overlap.
Missed times while stopped or busy do not cause a burst of catch-up copies.
A failed transfer leaves earlier backups in place. The next configured occurrence
tries again. A manual `create --live` is available at any time.

Omitting `keepLast` retains every archive. To opt into pruning, set
`schedule.keepLast` to the positive integer you want to keep. After a new verified
backup, only older verified automatic archives matching this series, scheduled
name and key qualify for removal. Manual archives and other series are separate.
A damaged or differently keyed archive can interrupt pruning. Keep old keys for
old backups. Storage-provider lifecycle and versioning policies apply separately.

## Back up from Settings

When Rinkie starts with `RINKIE_BACKUP_CONFIG`, Settings → Backups shows the
configured destination, whether the recovery key is usable, the next scheduled
time and the `.rkb` archives in the destination. It never asks for a key or path.
**Back up now** runs the same verified live backup as `create --live --config`
and names it `rinkie-manual-<UTC time>-<random>.rkb`. It never removes an archive,
and scheduled retention never selects it. **Verify newest** reads the most recently
modified archive in full with the configured key. On S3, each backup uploads once
and downloads once to compare, and verification downloads the archive.

Results stay listed until Rinkie restarts. Stopping Rinkie cancels a running
backup and removes its staging folder. After a crash, a `.rinkie-backup-*`
folder with partial encrypted data can remain in the destination. Delete it.

## Recover an entire Instance

Use a trusted archive, a **new home path that does not exist**, private temporary
storage and enough free space for the recovered data. A live archive can restore
to a fresh embedded database without opening a TCP listener. The recovery
command does not start the app, API, workers or Routines.

```sh
recovered="$HOME/rinkie-recovered"
node scripts/backup.ts restore "$archive" "$recovered" --key-file "$key"
```

For a live archive and a separate PostgreSQL server, first provision a new,
empty database with a role allowed to create the Rinkie schema. Set
`RINKIE_RESTORE_DATABASE_URL` in the private recovery environment to its
PostgreSQL URL, including the host and database name. `--external` uses that
variable exclusively for the target. The following example reads configured
storage.

```sh
node scripts/backup.ts restore before-update.rkb "$recovered" --external --config "$config"
```

The command rebuilds the saved schema from matching local migration files,
loads the data and checks foreign keys in one transaction. Normal startup
applies later migrations. A database and a filesystem cannot share one atomic
commit. If interrupted at publication, inspect both before proceeding. Use a
fresh destination for another attempt. Protect any leftover `.rinkie-restore-*`,
`.rinkie-sqlite-*` or `.rinkie-import-*` directory as private decrypted data.

Restore any external configuration, especially a separately supplied
`RINKIE_VAULT_KEY`. External accounts, Machine files, remote Computer disks,
provider credentials supplied outside the home and the backup config itself
need separate recovery.

[Folders shared from the Mac app](desktop-folders.md) stay stopped after recovery,
including links that were active at backup time. To resume, open the local
Instance in the Mac app, review the saved grants and select the original folder.
Manually linked Machines retain their existing bridge settings and grants.

The standalone CLI runs separately from the desktop launcher. If your external
vault key is in the trusted local [provider file](self-host.md#optional-provider-settings),
pass it to the restore command in place of the plain invocation above.

```sh
node --env-file="$HOME/.config/rinkie/sandboxes.env" scripts/backup.ts restore "$archive" "$recovered" --key-file "$key"
```

Live restores list `accountIssues` for saved connections and Machines whose
credentials could not be opened with the restored or supplied vault key, and
for expired connections without usable refresh credentials. Run restore in
private because this list can contain account names. Recovery keeps these
records. Supply the original key or reconnect where needed. This local check
does not contact providers, refresh sign-ins, resolve secret references or
prove that remote access is still valid. Also check model providers and
externally configured accounts after recovery. For a stopped-home archive,
check all accounts after startup because restore leaves PostgreSQL offline.

Keep the original offline for cutover. For a drill, isolate the recovery host
from external services. Devices, revocations, pending actions, temporary chats
and stored memory reflect the backup time. Workers can resume outstanding work
as soon as the Instance starts. Review permissions and actions that changed
after the backup before reconnecting. Use the recovered database URL as
`DATABASE_URL` for external recovery, or unset it for embedded recovery.

```sh
RINKIE_HOME="$recovered" npm start
```

Check a paired device, a revoked device, a saved conversation and downloads
from multiple Library versions. Write a new version and confirm it survives
another restart. Keep the original and backup until those checks succeed.

## Copy or recover one Rink

Use `list-rinks` on the running source and set `rink` to its ID. Preview with the same
options you intend to use. This example leaves out private memory and
temporary conversations. Choose `include` or `exclude` separately for each.

```sh
node scripts/backup.ts list-rinks
node scripts/backup.ts export-rink "$rink" --preview --memory exclude --temporary-chats exclude
node scripts/backup.ts export-rink "$rink" "$HOME/editor.rkb" --memory exclude --temporary-chats exclude --key-file "$key"
node scripts/backup.ts verify "$HOME/editor.rkb" --key-file "$key"
```

The copy includes the profile, public Group description, Mind, model and
approval preferences, profile history, sole-member conversations, messages,
drafts, files with all versions and Routine definitions. The memory switch
controls owned memory rows and `USER.md` and `MEMORY.md` in both current
and historical settings. The temporary switch also controls temporary threads
and their files.

**Facts and pasted secrets may remain in ordinary text, instructions, files
and chat history.**
Review what you share. Files and conversations involving other Rinks, account
access, credentials, grants, Run internals, saved Routine checkpoints and
active work stay behind. References within the copy follow the new IDs.
Detached references keep available labels or quotations as text. The
preview reports exclusions.

On the initialized receiving Instance, choose both privacy options again.
The receiving operator can exclude more material. An import cannot recover
items omitted at export. Each import assigns fresh IDs and an unconfigured
Computer, with no inherited service grants. History records the importer as
`import`. Choosing `--routines disabled` imports the definitions without firing
them. Choosing `--routines preserve` keeps their saved activation and due times.
**Due work may run immediately with the receiving Instance’s available models.**

```sh
node scripts/backup.ts import-rink "$HOME/editor.rkb" --preview --memory exclude --temporary-chats exclude --routines disabled --key-file "$key"
node scripts/backup.ts import-rink "$HOME/editor.rkb" --memory exclude --temporary-chats exclude --routines disabled --key-file "$key"
```

Import checks existing Library objects before adding new ones. A crash or
storage failure during publication can leave unreferenced content. Protect
the home and avoid manually deleting hashes that another file may share.

To extract a Rink from a whole live archive, restore it with `--external` to
an isolated, disposable database and new home. Point `RINKIE_HOME` and
`DATABASE_URL` at that recovery. With the matching release, use `list-rinks`
and `export-rink` there without starting workers. Then import the selected
copy into your intended Instance. Use whole-Instance recovery when you need
original IDs, shared history, permissions or pending work.
