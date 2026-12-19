-- A retry must not turn the same upload into a new file after Delete.
-- Retain a one-way fingerprint, not the original request ID or its metadata.
create table deleted_uploads (fingerprint bytea primary key);

-- Filesystem work starts only after the removal commits. Forget each
-- address as soon as it is unlinked or another version still needs it.
create table file_deletions (
  file text not null, hash text not null check (hash ~ '^[a-f0-9]{64}$'),
  primary key (file, hash)
);
create index versions_by_hash on versions(hash);
