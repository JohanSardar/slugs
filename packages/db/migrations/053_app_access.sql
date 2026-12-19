-- Owner, Dec 19: "why would they be read only? what about the million of people that want to
-- use agent to write on those apps". A Slug has access to an app or none. Reads run and changes
-- follow the app's approval setting. Earlier read and write grants both become access.
alter table connections drop constraint connections_check;
alter table connections alter column personal_access type boolean using personal_access is not null;
alter table connections alter column personal_access set default false;
alter table connections alter column personal_access set not null;

-- Converting the map is not a change in access. Keep the version each grant began at.
drop trigger connection_grants on connections;
create function pg_temp.slugs(grants jsonb) returns text[] language sql immutable as $$
  select array(select jsonb_object_keys(grants))
$$;
alter table connections alter column grants drop default;
alter table connections alter column grants type text[] using pg_temp.slugs(grants);
alter table connections alter column grants set default '{}';

create function sync_connection_grants() returns trigger language plpgsql as $$
begin
  select coalesce(jsonb_object_agg(slug,coalesce(old.grant_versions->slug,to_jsonb(old.version))), '{}')
    into new.grant_versions
    from unnest(new.grants) as slug
    where slug=any(old.grants);
  return new;
end
$$;
create trigger connection_grants before update of grants on connections
  for each row execute function sync_connection_grants();

create or replace function inherits_connection(c connections, agent text)
returns boolean language sql stable as $$
  select c.personal_access and c.error is null and not agent=any(c.revoked_personal)
    and exists (select from owner_personal_slugs where id=agent)
$$;
drop function connection_permission(connections, text, text);
-- Explicit grants keep their scope. Inherited access needs a personal Slug in its own
-- non-isolated chat.
create function connection_access(c connections, agent text, conversation text)
returns boolean language sql stable as $$
  select agent=any(c.grants) or (inherits_connection(c,agent) and exists (
    select from chats h where h.id=conversation and h.kind<>'isolated'
      and agent=any(h.members) and h.members <@ array(select id from owner_personal_slugs)
  ))
$$;
