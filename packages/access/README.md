# Instance access

Pairing codes work once. Devices stay authorized until revoked. PostgreSQL holds SHA-256 digests of both credentials. The caller handles transport, session cookies and event delivery.

Keep the owner-only `RINKIE_HOME/vault.key` separate from database backups, or supply the same random 32-byte key as 64 hexadecimal characters in `RINKIE_VAULT_KEY` to every process. Recovery needs the original key and the exact context. Use a stable context unique to the credential slot.

Only accept `op://` references from the owner. Seal the entire reference before storage. Resolution requires a trusted 1Password CLI v2 on PATH and an explicit `OP_SERVICE_ACCOUNT_TOKEN` with read access. Grant only the vaults needed. The reference is visible in CLI arguments. Resolution returns UTF-8 text and requires access to 1Password. There is no desktop sign-in, interactive fallback or offline cache. Never log resolved values or send them to a model.
