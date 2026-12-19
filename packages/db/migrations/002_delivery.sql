alter table runs add column consumed integer not null default 0;
alter table runs add column delivery text unique;
create table revisions (
  run text not null references runs, revision integer not null, instruction text not null,
  created timestamptz not null default clock_timestamp(), primary key (run,revision)
);
create table deliveries (
  run text not null references runs, revision integer not null, message text not null references messages,
  primary key(run, revision)
);
create table drafts (
  chat text primary key references chats, body text not null, parts jsonb not null default '[]', updated timestamptz not null default now()
);
