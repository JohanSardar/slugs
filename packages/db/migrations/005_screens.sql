-- One desktop per provider runtime. A preview by another Run or a paired
-- device cannot stand in for the current worker seeing a handed-back screen.
alter table computers add column screen_changed boolean not null default false;
create table screen_observations (
  computer text not null references computers on delete cascade,
  run text not null references runs on delete cascade,
  generation integer not null,
  revision integer not null,
  primary key (computer, run)
);

-- Revocation can happen in a different process, with the controller offline.
create function release_revoked_screens() returns trigger language plpgsql as $$
begin
  update computers set control=null, updated=clock_timestamp() where control=new.id;
  return new;
end
$$;
create trigger release_revoked_screens after update of revoked on devices
  for each row when (old.revoked is null and new.revoked is not null)
  execute function release_revoked_screens();
