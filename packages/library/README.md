# Library

Server-side versioned files. Rows live in `files` and `versions`. Contents live once per SHA-256 under `<RINKIE_HOME>/library/<first two hex>/<hash>`, written to a temp file, fsynced and renamed, with directories `0700` and files `0600`.

## Access

`scope` is `{ rink, chat }` for Rink tools. Leave it out only for the authenticated Owner, who sees every file.

- The Rink must be a member of `chat` (403), and the chat must exist (404).
- From `main` or `chat` conversations, a Rink sees its own files from all its `main`/`chat` conversations plus every file saved in the current chat.
- From `temporary`, `isolated`, `group` and `thread` conversations, it sees exactly the files saved in that chat, including other members' files in a group.
- Files from another Rink's private conversations are never visible. A file outside scope reads as 404 so its existence does not leak.
- `updateFile` has no scope. It is Owner authority. A tool that exposes it must first confirm the file is in scope with `listFiles` or `readFileVersion`.
- `rinks.shares` is not consulted. Cross-Rink file sharing is not modelled yet.

## Versions

- Each new upload without `base` creates a file, even when the name and contents match another file.
- With `base`, the base file is locked and `base.version` must be the latest version or the call fails with 409. Concurrent edits on one base therefore produce exactly one new version. The new version keeps the file's original chat and Rink, even when saved from another chat in scope.
- `restoreVersion(tx, ref, base, by?)` copies an old version's row (hash, size, MIME) as a new latest version. It never rewrites history.
- `name`, `folder` and `pinned` are per file, because the schema has no per-version name. A `base` save with a different name renames the file, and older versions then read back with the current name. MIME is per version.
- `run` must belong to the saving Rink (403). This module does not check run generation or revision. The caller rechecks the run's generation in the same transaction.
- Every save, restore and update emits a `file` change (`{ file, version }` or `{ file }`) on the transaction, with the file's chat and the run when given.

### Retrying an upload

`POST /api/files` accepts an optional `upload` query parameter. Generate a fresh UUID per intended upload and keep it across retries. Without it each request retains the original create or edit behavior.

The first successful request records its UUID and a digest of the original metadata on the saved version. An exact retry checks access and stored bytes, then returns that same `{ file, version }` without another save or event, including after a rename or later edit. Reusing the UUID with different bytes, Rink, chat, name, MIME, folder or base returns 409. A failed transaction leaves the UUID available.

Keyed creates can include `folder` in the same request. A keyed edit with `file` and `version` can omit `name` to save only the contents and preserve a concurrent rename.

## Contents and downloads

- Names must be non-blank and contain no control characters. Folders may be empty. Names are metadata only and never become paths.
- MIME must be `type/subtype` with optional parameters. The type and subtype are lowercased, and parameters are kept as written. Anything else, including CR/LF, is a 400.
- `downloadHeaders` always returns an attachment with `nosniff` and a `sandbox` CSP, with an ASCII fallback name and an RFC 5987 UTF-8 name. Previews that render inline are the caller's own sandboxing decision.
- Each read re-hashes the blob. A missing or altered blob is a 500, never wrong bytes.
- `versions.bytes` is a Postgres `integer`, so one version is limited to 2 GiB − 1 byte, and contents are held in memory.

## Not handled here

- A transaction that rolls back after its blob was written leaves an unreferenced blob. There is no sweeper yet. A sweeper must not delete blobs from transactions that are still open.
- Deleting files or versions, and search, are not implemented.
- On macOS, `fsync` does not force the drive cache (`F_FULLFSYNC`). Linux servers get the full guarantee.

## Access

The Library is private to the Instance. File reads and previews use authenticated routes. There is no public viewer or snapshot or live link endpoint. Keep migration 034 unchanged so older archives can verify its checksum. Its historical table is unused.
