-- Plugin marketplaces the owner saved. Each refresh pins the listing to one commit.
-- Saving a marketplace installs nothing and grants no account access.
create table plugin_marketplaces (
  id text primary key,
  repo text not null,
  ref text,
  folder text not null default '',
  name text not null,
  sha text not null,
  plugins jsonb not null,
  added timestamptz not null default now(),
  refreshed timestamptz not null default now(),
  unique nulls not distinct (repo, ref, folder)
);
-- The exact package a Rink proposed in chat, kept out of the approval card.
-- Approval installs these files, never a fresh download.
create table plugin_proposals (
  id text primary key,
  run text not null references runs on delete cascade,
  package jsonb not null,
  created timestamptz not null default now()
);
