-- A change can carry the exact references from its owner message.
-- A Group request may deliver that message to several Rinks.
alter table revisions add column message text references messages;
create index revision_message on revisions(message) where message is not null;
