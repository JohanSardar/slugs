# Rinkie backups

See [Back up and recover Rinkie](../../docs/backup.md) for key creation, manual
and scheduled backups, local and S3-compatible storage, verification, recovery
and independent Rink copies. Run `node scripts/backup.ts --help` from the checkout.

- `RINKIE01` is the original stopped embedded PostgreSQL 18 home archive.
- `RINKIE02` carries either a live logical Instance snapshot or a scoped Rink copy.
  Its authenticated header identifies the contents. Instance snapshots store
  data and migration hashes. Restore runs SQL from the matching checkout.

Both formats use independently salted keys, ordered AES-256-GCM records and
an authenticated end marker. Protect the separate recovery key and rehearse
restoring the data before relying on a backup.
