-- Never promote a formerly invited device to owner.
update devices set revoked=now() where person <> 'owner' and revoked is null;
update computers set control=null where control in (select id from devices where person <> 'owner');
update machines set url='',encrypted='',link_secret=null,version=version+1,grant_versions='{}'
  where link_device in (select id from devices where person <> 'owner') and link_secret is not null;
alter table devices drop column person;

-- Keep historical attribution without retaining a membership directory.
alter table messages add column author_name text;
update messages m set author_name=p.name from people p where m.author=p.id and p.id<>'owner';
alter table messages drop column author;

-- Existing Rinks outside the owner's personal set must not inherit new app grants.
alter table rinks add column personal_access boolean not null default true;
update rinks set personal_access=false where id not in (select id from owner_personal_rinks);
create or replace view owner_personal_rinks as select id from rinks where personal_access;
alter table rinks drop column workspace, drop column shared_from, drop column shares;
alter table memories drop column readers, drop column reader_revisions;
drop table invites, workspace_members, workspaces, people, shares;
update config_history set data=data-'shares' where data ? 'shares';
