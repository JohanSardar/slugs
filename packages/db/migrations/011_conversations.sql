-- A selection is an explicit response to a card, independent of ordinary reply text.
alter table messages add column choice jsonb;

-- A branch of a thread retains the thread's privacy but copies its history.
alter table chats add column branch boolean not null default false;
alter table chats add column temporary boolean not null default false;

update chats set branch=true where origin is not null and kind <> 'thread';

-- Follow the source of each existing thread, including nested replies and edits.
with recursive private_chats(id) as (
  select id from chats where kind='temporary'
  union
  select c.id from private_chats p join messages m on m.chat=p.id join chats c on c.origin=m.id
)
update chats set temporary=true where id in (select id from private_chats);
