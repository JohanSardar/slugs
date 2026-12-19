# Instance access

Pairing codes work once. Devices stay authorized until revoked. PostgreSQL holds SHA-256 digests of both credentials. The caller handles transport, session cookies and event delivery.

Keep the owner-only `SLUGS_HOME/vault.key` separate from database backups, or supply the same random 32-byte key as 64 hexadecimal characters in `SLUGS_VAULT_KEY` to every process. Recovery needs the original key and the exact context. Use a stable context unique to the credential slot.
