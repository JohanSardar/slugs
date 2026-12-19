-- Read-only links to one Library file. A snapshot keeps the chosen version and
-- name; a live link follows the latest version. Deleting the file ends its links.
-- Only a digest of the link secret is looked up. The sealed copy lets the Owner
-- copy the link again. Passwords are stored as salted scrypt digests.
create table shares (
  id text primary key,
  file text not null references files on delete cascade,
  mode text not null check (mode in ('snapshot','live')),
  version integer,
  name text,
  token_digest text not null unique,
  sealed text not null,
  password text,
  expires timestamptz,
  created timestamptz not null default now(),
  check ((mode = 'snapshot') = (version is not null and name is not null)),
  foreign key (file, version) references versions(file, version) on delete cascade
);
create index shares_by_file on shares(file);
