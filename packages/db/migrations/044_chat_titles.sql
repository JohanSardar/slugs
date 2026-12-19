-- An omitted title follows the opening request. Keep stored titles intact,
-- including the defaults in earlier builds and any explicit rename.
alter table chats add column automatic_title boolean not null default false;
update chats c set automatic_title=true
where c.origin is null and c.kind <> 'main'
  and c.title=case when c.kind='group' then 'New group' else 'New conversation' end
  and not exists(select from events e where e.chat=c.id and e.kind='chat.updated');
