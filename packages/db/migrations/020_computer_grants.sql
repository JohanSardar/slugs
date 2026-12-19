-- A name or mode edit does not revoke access. Removing and later restoring a
-- member must not revive work tied to the previous grant.
alter table computers add column access_grants jsonb not null default '{}';

create function sync_computer_grants() returns trigger language plpgsql as $$
declare
  prior jsonb;
begin
  if tg_op='INSERT' then
    -- Instance restores supply the original IDs. New Computers start empty.
    prior := new.access_grants;
  elsif (old.location='unconfigured' and old.external is null)
     or (old.location,old.external) is not distinct from (new.location,new.external) then
    -- First provision keeps the original grants. Replacing a runtime does not.
    prior := old.access_grants;
  end if;
  select jsonb_object_agg(rink,coalesce(prior->>rink,gen_random_uuid()::text))
    into new.access_grants
    from (select distinct unnest(array_prepend(new.owner,new.members)) as rink) members;
  return new;
end
$$;

create trigger sync_computer_grants
  before insert or update of owner,members,location,external,access_grants on computers
  for each row execute function sync_computer_grants();

update computers set access_grants='{}';
