-- Approval edits must not rotate the grant versions used by actions and receipts.
alter table connections
  add column ask_first boolean not null default false,
  add column approval_revision integer not null default 0;
