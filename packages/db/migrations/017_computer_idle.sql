-- No timer until an owner supplies one. A NULL idle_since means the worker
-- must confirm background processes have finished before starting the clock.
alter table computers
  add column idle_seconds double precision check (idle_seconds > 0 and idle_seconds < 'Infinity'),
  add column idle_since timestamptz default clock_timestamp();

-- Include handback by device revocation as well as explicit release.
create function reset_computer_idle() returns trigger language plpgsql as $$
begin
  -- An edit or handback cannot tell us whether a detached command ended.
  -- Check existing work on first enabling the timer on a running Computer too.
  if old.state='running' and new.state='running' and new.mode='auto'
    and new.idle_seconds is not null
    and (old.idle_since is null or old.mode<>'auto' or old.idle_seconds is null) then
    new.idle_since := null;
  else
    new.idle_since := clock_timestamp();
  end if;
  return new;
end
$$;
create trigger reset_computer_idle before update of control,state,mode,idle_seconds on computers
  for each row when (old.control is distinct from new.control or old.state <> new.state
    or old.mode <> new.mode or old.idle_seconds is distinct from new.idle_seconds)
  execute function reset_computer_idle();
