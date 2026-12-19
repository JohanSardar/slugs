-- Edits replace the row. Keep the last revision even after a revocation so
-- a delayed grant cannot reopen access after another device removed it.
alter table memories
  add column readers text[] not null default '{}',
  add column reader_revisions jsonb not null default '{}';
