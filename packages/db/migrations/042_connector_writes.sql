-- Captured at preflight, including while the external outcome is still unknown.
alter table effects add column write_grant integer;

-- A chat reply can cover several questions and race another reply.
create table question_runs (
  decision text not null references decisions on delete cascade,
  run text not null references runs on delete cascade,
  revision integer not null,
  primary key (decision,run,revision)
);
create index questions_by_run on question_runs(run,revision);
