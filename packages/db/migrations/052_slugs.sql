-- The product is Slugs and each bot is a Slug. Rename in place so every row stays.
alter table rinks rename to slugs;
alter view owner_personal_rinks rename to owner_personal_slugs;
alter table config_history rename column rink to slug;
alter table files rename column rink to slug;
alter table memories rename column rink to slug;
alter table messages rename column rink to slug;
alter table routines rename column rink to slug;
alter table runs rename column rink to slug;
do $$
declare c record;
begin
  for c in select conrelid::regclass as tbl, conname from pg_constraint
    where connamespace = 'public'::regnamespace and conname ~ 'rink'
  loop
    execute format('alter table %s rename constraint %I to %I',
      c.tbl, c.conname, replace(c.conname, 'rink', 'slug'));
  end loop;
  for c in select relname from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'i' and relname ~ 'rink'
  loop
    execute format('alter index %I rename to %I', c.relname, replace(c.relname, 'rink', 'slug'));
  end loop;
end
$$;

-- Function bodies are stored as text, so they are written again with the new names.
create or replace function invalidate_screen_observations() returns trigger language plpgsql as $$
begin
  delete from screen_observations o using runs r
  where o.computer=new.id and r.id=o.run and
    (new.state<>'running' or new.external is distinct from old.external
     or (r.slug<>new.owner and not r.slug=any(new.members)));
  return new;
end
$$;
create or replace function sync_computer_grants() returns trigger language plpgsql as $$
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
  select jsonb_object_agg(slug,coalesce(prior->>slug,gen_random_uuid()::text))
    into new.access_grants
    from (select distinct unnest(array_prepend(new.owner,new.members)) as slug) members;
  return new;
end
$$;
create or replace function sync_link_grants() returns trigger language plpgsql as $$
begin
  if tg_argv[0]='reset' then
    new.grant_versions := '{}';
  else
    select coalesce(jsonb_object_agg(slug,coalesce(old.grant_versions->slug,to_jsonb(old.version))), '{}')
      into new.grant_versions
      from jsonb_each(new.grants) as g(slug,permission)
      where old.grants->slug = permission;
  end if;
  return new;
end
$$;
create or replace function inherits_connection(c connections, agent text)
returns boolean language sql stable as $$
  select c.personal_access is not null and c.error is null and not agent=any(c.revoked_personal)
    and exists (select from owner_personal_slugs where id=agent)
$$;
create or replace function connection_permission(c connections, agent text, conversation text)
returns text language sql stable as $$
  select coalesce(c.grants->>agent, case when inherits_connection(c,agent)
    and exists (
      select from chats h where h.id=conversation and h.kind<>'isolated'
        and agent=any(h.members) and h.members <@ array(select id from owner_personal_slugs)
    ) then c.personal_access end)
$$;

-- Stored JSON uses the new names too: the mention key, a setup card's Computer, the tool,
-- the event and an earlier review target.
create function pg_temp.renamed(j jsonb) returns jsonb language sql immutable as $$
  select replace(replace(replace(replace(replace(j::text,
    '"rink":', '"slug":'),
    '"id": "rink:', '"id": "slug:'),
    '"configure_rink"', '"configure_slug"'),
    '"rink.saved"', '"slug.saved"'),
    '"target": "rink"', '"target": "slug"')::jsonb
$$;
update messages set parts = pg_temp.renamed(parts) where parts::text ~ 'rink';
update drafts set parts = pg_temp.renamed(parts) where parts::text ~ 'rink';
update events set data = pg_temp.renamed(data) where data::text ~ 'rink';
update events set kind = 'slug.saved' where kind = 'rink.saved';
update decisions set action = pg_temp.renamed(action) where action::text ~ 'rink';
update runs set payload = pg_temp.renamed(payload) where payload::text ~ 'rink';
update effects set tool = 'configure_slug' where tool = 'configure_rink';
update effects set args = pg_temp.renamed(args), receipt = pg_temp.renamed(receipt)
  where args::text ~ 'rink' or receipt::text ~ 'rink';
update transcript set message = pg_temp.renamed(message) where message::text ~ 'rink';
