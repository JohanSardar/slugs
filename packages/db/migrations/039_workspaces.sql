-- People and Workspaces. Every existing device belongs to the Instance owner,
-- whose personal Workspace holds every existing Rink.
create table people (
  id text primary key, name text not null, created timestamptz not null default now()
);
insert into people(id,name) values('owner','Owner');
-- A personal Workspace names the one person it belongs to.
create table workspaces (
  id text primary key, name text not null, personal text unique references people,
  created timestamptz not null default now()
);
insert into workspaces(id,name,personal) values('personal','Personal','owner');
create table workspace_members (
  workspace text not null references workspaces on delete cascade,
  person text not null references people,
  role text not null check(role in ('owner','member')),
  added timestamptz not null default now(),
  primary key(workspace,person)
);
insert into workspace_members(workspace,person,role) values('personal','owner','owner');
alter table devices add column person text not null default 'owner' references people;
-- A Rink shared into a Workspace is a separate Rink there. shared_from keeps
-- the link to the private original so its owner can share more later.
alter table rinks
  add column workspace text not null default 'personal' references workspaces,
  add column shared_from text references rinks;
create index rinks_by_workspace on rinks(workspace);
-- Who wrote a request, so people in a shared Workspace can tell each other apart.
alter table messages add column author text references people;
-- An invitation code, stored as a digest. A code with a person adds a device
-- for someone already here. Without one it brings a new person in.
create table invites (
  digest text primary key,
  workspace text not null references workspaces on delete cascade,
  person text references people,
  name text not null,
  role text not null check(role in ('owner','member')),
  invited_by text not null references people,
  created timestamptz not null default now()
);
