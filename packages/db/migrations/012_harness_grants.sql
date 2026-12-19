-- A new grant gets a new identity, even when restoring the same CLI.
create table harness_grants (
  id text primary key,
  computer text not null references computers on delete cascade,
  rink text not null references rinks on delete cascade,
  cli text not null,
  unique (computer, rink, cli)
);
