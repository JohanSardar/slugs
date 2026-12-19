-- Keep device digests and revocations intact, including previously signed-in devices.
alter table devices drop column account_session, drop column account;
drop table account_claim;
