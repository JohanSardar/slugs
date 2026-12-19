-- Approved decision 4: changes in connected apps are drafts the owner approves.
-- Every app asks before changes, so Rinks with an app can draft them.
alter table connections alter column ask_first set default true;
update connections set ask_first=true where not ask_first;
update connections set personal_access='write' where personal_access='read';
update connections set grants=(select jsonb_object_agg(k,'write') from jsonb_object_keys(grants) k)
  where exists (select from jsonb_each_text(grants) where value='read');
