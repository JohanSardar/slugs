-- Keep the version at which each Rink's current permission began. A missing
-- entry uses the current link version, including on upgrade and new grants.
alter table machines add column grant_versions jsonb not null default '{}';
alter table connections add column grant_versions jsonb not null default '{}';

create function sync_link_grants() returns trigger language plpgsql as $$
begin
  if tg_argv[0]='reset' then
    new.grant_versions := '{}';
  else
    select coalesce(jsonb_object_agg(rink,coalesce(old.grant_versions->rink,to_jsonb(old.version))), '{}')
      into new.grant_versions
      from jsonb_each(new.grants) as g(rink,permission)
      where old.grants->rink = permission;
  end if;
  return new;
end
$$;

create trigger machine_grants before update of grants on machines
  for each row execute function sync_link_grants();
create trigger connection_grants before update of grants on connections
  for each row execute function sync_link_grants();

-- Reconnect and catalog refresh replace the capabilities and increment version.
-- A routine OAuth token refresh preserves both.
create trigger reset_connection_grants before update of capabilities on connections
  for each row execute function sync_link_grants('reset');
