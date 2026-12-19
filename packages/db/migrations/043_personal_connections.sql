-- Only the Instance owner manages connected accounts. A shared copy has
-- separate grants even if its original belongs to the personal Workspace.
create view owner_personal_rinks as
  select r.id from rinks r join workspaces w on w.id=r.workspace
  where w.personal='owner' and r.shared_from is null;

alter table connections
  add column personal_access text check (personal_access is null or
    (personal_access in ('read','write') and kind<>'webdav')),
  add column revoked_personal text[] not null default '{}';

-- Old grants are full replacements. Remember previously granted Rinks now
-- absent from the map, and leave a full revocation off across reconnects.
with edits as (
  select data->>'account' account, data->'grants' grants from events
  where kind='access.changed' and data->>'table'='connections'
)
update connections c set personal_access='read',
  revoked_personal=array(
    select distinct k from edits e, jsonb_object_keys(e.grants) k
    where e.account=c.id and not c.grants ? k
  )
where kind<>'webdav' and (grants<>'{}' or not exists (
  select from edits where account=c.id
));

create function inherits_connection(c connections, agent text)
returns boolean language sql stable as $$
  select c.personal_access is not null and c.error is null and not agent=any(c.revoked_personal)
    and exists (select from owner_personal_rinks where id=agent)
$$;

-- Explicit permissions retain their existing scope. Inherited permissions
-- require a personal Rink in its own non-isolated chat.
create function connection_permission(c connections, agent text, conversation text)
returns text language sql stable as $$
  select coalesce(c.grants->>agent, case when inherits_connection(c,agent)
    and exists (
      select from chats h where h.id=conversation and h.kind<>'isolated'
        and agent=any(h.members) and h.members <@ array(select id from owner_personal_rinks)
    ) then c.personal_access end)
$$;
