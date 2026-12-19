-- A Check records the model’s assessment and the versions that were available to it.
create table reviews (
  reviewer text primary key references runs,
  source text not null references runs,
  revision integer not null,
  verdict text not null check (verdict in ('verified','incomplete','uncertain')),
  details text not null,
  evidence jsonb not null,
  created timestamptz not null default clock_timestamp(),
  unique(source,revision)
);
alter table runs add column request_digest text;
