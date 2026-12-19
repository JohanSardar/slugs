-- Personal Instance. The only principals with full workspace access are paired Owner devices.
create table devices (
  id text primary key, name text not null, digest text unique not null,
  created timestamptz not null default now(), revoked timestamptz
);
create table pairings (
  digest text primary key, name text not null, created timestamptz not null default now()
);
create table rinks (
  id text primary key, name text not null, mark integer not null,
  model text not null, effort text, helper_model text, check_model text, fallbacks text[] not null default '{}',
  mode text not null default 'auto' check(mode in ('ask','auto','full')),
  mind jsonb not null default '{}', shares text[] not null default '{}',
  revision integer not null default 1, created timestamptz not null default now()
);
create table chats (
  id text primary key, title text not null, members text[] not null check(cardinality(members)>0),
  kind text not null check(kind in ('main','chat','group','isolated','temporary','thread')),
  origin text, created timestamptz not null default now()
);
create table messages (
  id text primary key, chat text not null references chats, rink text references rinks,
  role text not null check(role in ('user','assistant','event')), body text not null, parts jsonb not null default '[]',
  reply text references messages, run text, pinned boolean not null default false, bookmarked boolean not null default false,
  created timestamptz not null default clock_timestamp(), seq bigint generated always as identity unique
);
create index conversation on messages(chat,seq);
create table runs (
  id text primary key, chat text not null references chats, rink text not null references rinks,
  parent text references runs, root text not null, origin text references messages,
  kind text not null check(kind in ('chat','helper','check','routine','peer')),
  lane text not null, title text not null, input text not null, model text, effort text,
  payload jsonb not null default '{}', state text not null default 'queued'
    check(state in ('queued','running','waiting','checking','done','failed','stopped','paused')),
  revision integer not null default 1, generation integer not null default 0, lease timestamptz,
  progress text, result text, error text, partial text not null default '',
  created timestamptz not null default clock_timestamp(), updated timestamptz not null default clock_timestamp(),
  seq bigint generated always as identity unique
);
create unique index lane_owner on runs(lane) where state='running';
create index queue on runs(state,seq);
create index family on runs(parent);
create index history on runs(chat,rink,seq);
create table transcript (
  seq bigint generated always as identity primary key,
  run text not null references runs, revision integer not null, message jsonb not null, created timestamptz not null default clock_timestamp()
);
create index turns on transcript(run,seq);
create table checkpoints (
  lane text not null, through bigint not null, summary text not null, source_ids text[] not null,
  created timestamptz not null default now(), primary key(lane,through)
);
create table effects (
  run text not null references runs, revision integer not null, call text not null,
  tool text not null, args jsonb not null, state text not null, receipt jsonb,
  started timestamptz not null default clock_timestamp(), finished timestamptz,
  primary key(run,revision,call)
);
create table decisions (
  id text primary key, run text not null references runs, revision integer not null, call text not null,
  kind text not null, question text not null, action jsonb, answer text,
  created timestamptz not null default clock_timestamp(), resolved timestamptz, unique(run,revision,call)
);
create table routines (
  id text primary key, rink text not null references rinks, chat text not null references chats,
  title text not null, instruction text not null, trigger text not null,
  zone text not null, enabled boolean not null, next_at timestamptz, last_at timestamptz, created timestamptz not null default now()
);
create index upcoming on routines(next_at) where enabled;
create table occurrences (
  routine text not null references routines, occurrence text not null, run text not null references runs,
  primary key(routine, occurrence)
);
create table files (
  id text primary key, rink text not null references rinks, chat text not null references chats,
  name text not null, pinned boolean not null default false, folder text not null default '', created timestamptz not null default now()
);
create table versions (
  file text not null references files, version integer not null, hash text not null, bytes integer not null,
  mime text not null, run text references runs, revision integer, created timestamptz not null default clock_timestamp(),
  primary key(file,version)
);
create table memories (
  id text primary key, rink text not null references rinks, body text not null,
  source text references messages, created timestamptz not null default now()
);
create table connections (
  id text primary key, name text not null, kind text not null, url text, encrypted text,
  grants jsonb not null default '{}', capabilities jsonb not null default '[]', error text, version integer not null default 1
);
create table computers (
  id text primary key, name text not null, location text not null, external text,
  owner text not null references rinks, members text[] not null default '{}', mode text not null default 'auto',
  state text not null default 'unconfigured', control text, updated timestamptz not null default now()
);
create table notices (
  id text primary key, chat text not null references chats, run text references runs, title text not null, body text not null,
  seen boolean not null default false, created timestamptz not null default clock_timestamp()
);
create table config_history (
  id text primary key, rink text not null references rinks, revision integer not null,
  actor text not null, data jsonb not null, created timestamptz not null default now(), unique(rink,revision)
);
-- One cursor across all clients. Allocate at the end of each transaction under one lock.
create table events (
  seq bigint generated always as identity primary key, v smallint not null default 1, created timestamptz not null default clock_timestamp(),
  kind text not null, chat text, run text, data jsonb not null default '{}'
);
create index timeline on events(run,seq);
create index chat_events on events(chat,seq);
