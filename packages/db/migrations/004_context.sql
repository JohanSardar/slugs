create table contexts (
  run text not null references runs, generation integer not null, revision integer not null,
  created timestamptz not null default clock_timestamp(), system_prompt text not null, dynamic_context jsonb not null,
  history text[] not null, tools jsonb not null, pi text not null, model text not null, checkpoint bigint,
  primary key(run,generation,model)
);
create index decisions_pending on decisions(run,revision) where resolved is null;
create index work_recent on runs(state,updated);
create table machines (
  id text primary key,name text not null,url text not null,encrypted text not null,
  grants jsonb not null default '{}',version integer not null default 1
);
