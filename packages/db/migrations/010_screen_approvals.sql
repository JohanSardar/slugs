-- A reviewed input can cite a particular observation across worker claims.
-- Clearing the reference leaves ordinary same-generation input unchanged.
alter table screen_observations add column observation uuid;

-- A removed grant must not revive an observation if access is restored.
create function invalidate_screen_observations() returns trigger language plpgsql as $$
begin
  delete from screen_observations o using runs r
  where o.computer=new.id and r.id=o.run and
    (new.state<>'running' or new.external is distinct from old.external
     or (r.rink<>new.owner and not r.rink=any(new.members)));
  return new;
end
$$;
create trigger invalidate_screen_observations after update of state,external,members on computers
  for each row when (old.state is distinct from new.state or old.external is distinct from new.external
                    or not old.members <@ new.members)
  execute function invalidate_screen_observations();
