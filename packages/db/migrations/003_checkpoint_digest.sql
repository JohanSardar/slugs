-- Digest of the exact source messages a summary was built from. A changed or
-- removed message no longer matches, so the checkpoint is rebuilt.
alter table checkpoints add column digest text;
