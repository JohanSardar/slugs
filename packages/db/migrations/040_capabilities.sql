-- Mac control: the capabilities each Rink may ask a linked Mac for. {rink: ['screen','shell']}.
-- The Mac still checks its own switches and asks its owner for every request.
alter table machines add column control_grants jsonb not null default '{}';

-- Owner-held credentials. Every field value is sealed with the Instance vault key
-- and bound to the item id. A value may be an op:// reference read at use time.
-- label is shown in approval previews and never holds a secret ("Visa •••• 4242").
create table vault_items (
  id text primary key, name text not null, kind text not null check(kind in ('login','card','note')),
  fields jsonb not null default '{}', label text, grants text[] not null default '{}',
  version integer not null default 1, created timestamptz not null default now()
);

-- Opt-in desktop recording. Off unless the owner turns it on. No retention means
-- recordings stay until deleted.
alter table computers add column recording boolean not null default false,
  add column recording_days integer check(recording_days > 0);
create table recordings (
  id text primary key, computer text not null references computers on delete cascade,
  actor text not null, started timestamptz not null default clock_timestamp(), ended timestamptz
);
create unique index open_recording on recordings(computer,actor) where ended is null;
create table recording_steps (
  recording text not null references recordings on delete cascade, seq bigint generated always as identity,
  at timestamptz not null default clock_timestamp(), op text not null, summary text not null,
  png bytea, primary key(recording,seq)
);

-- External identities of a Rink and the conversations they carry.
create table rink_addresses (
  id text primary key, rink text not null references rinks on delete cascade,
  channel text not null check(channel in ('email','whatsapp','phone')), address text not null,
  external text, unique(channel,address)
);
-- A sender reaches a Rink only after the owner approves them for that Rink.
create table channel_contacts (
  rink text not null references rinks on delete cascade, channel text not null, address text not null,
  approved timestamptz, primary key(rink,channel,address)
);
create table channel_threads (
  id text primary key, rink text not null references rinks on delete cascade,
  local text not null references rink_addresses on delete cascade, peer text not null, subject text,
  updated timestamptz not null default clock_timestamp()
);
create table channel_messages (
  id text primary key, thread text not null references channel_threads on delete cascade,
  channel text not null, direction text not null check(direction in ('in','out')),
  external text, sender text not null, recipients text[] not null, subject text, body text not null,
  state text not null check(state in ('held','delivered','sent','failed')),
  created timestamptz not null default clock_timestamp(), seq bigint generated always as identity
);
create unique index channel_external on channel_messages(channel,direction,external) where external is not null;

create table meetings (
  id text primary key, rink text not null references rinks on delete cascade, url text not null,
  title text not null, starts timestamptz, bot text unique, state text not null,
  transcript jsonb not null default '[]', updated timestamptz not null default clock_timestamp()
);

create table calls (
  id text primary key, rink text not null references rinks on delete cascade,
  to_number text not null, from_number text not null, purpose text not null, sid text unique,
  state text not null, takeover text, recording jsonb, transcript text,
  events jsonb not null default '[]', updated timestamptz not null default clock_timestamp()
);

-- Merchants the owner registered, with their sealed API key and webhook secret.
create table merchants (
  id text primary key, name text not null, url text not null, encrypted text not null,
  webhook text not null, created timestamptz not null default now()
);
create table orders (
  id text primary key, rink text not null references rinks on delete cascade, run text,
  kind text not null check(kind in ('purchase','reservation')), merchant text not null references merchants,
  items jsonb not null, total bigint not null, currency text not null, payment text references vault_items,
  details jsonb not null default '{}', state text not null, external text, session text,
  tracking jsonb not null default '[]', events jsonb not null default '[]',
  created timestamptz not null default clock_timestamp(), updated timestamptz not null default clock_timestamp()
);
create unique index merchant_order on orders(merchant,external) where external is not null;
