-- Commit the installation record and the Rink's edited files together.
create table extensions (
  rink text not null references rinks on delete cascade,
  id text not null,
  name text not null,
  version text not null,
  source text not null,
  installed timestamptz not null default now(),
  files jsonb not null,
  primary key (rink, id)
);
