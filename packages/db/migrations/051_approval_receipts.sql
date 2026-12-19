-- Approvals no longer keep a searchable receipt of the grant each write used,
-- and the Ask before changes switch saves without a revision check.
alter table effects drop column write_grant;
alter table connections drop column approval_revision;
