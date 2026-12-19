-- Reactions on a message: who reacted and with which emoji.
alter table messages add column reactions jsonb not null default '[]';
-- Delete keeps a tombstone so replies, threads and runs that point at the
-- message stay valid. The content itself is cleared.
alter table messages add column deleted timestamptz;
-- A follow-up Routine scheduled from a message remembers that message.
alter table routines add column source text references messages on delete set null;
