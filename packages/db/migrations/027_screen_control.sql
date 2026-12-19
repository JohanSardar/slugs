-- Reacquiring the same desktop on the same device starts a new turn.
-- Settings edits and other devices watching it leave this identity alone.
alter table computers add column control_revision uuid not null default gen_random_uuid();
