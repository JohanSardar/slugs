-- Optional Rinkie account. At most one account claims this Instance at a time.
-- The claim says who may sign in from a new device. Each device is still
-- authorized and revoked on its own, exactly like a paired device.
create table account_claim (
  singleton boolean primary key default true check (singleton),
  instance uuid not null default gen_random_uuid(),
  subject uuid not null,
  email text,
  claimed timestamptz not null default now()
);
-- Devices that signed in with the account remember which account sign-in made them.
-- A revoked device's sign-in cannot make another device.
alter table devices add column account uuid, add column account_session uuid;
create index devices_account_session on devices(account_session) where account_session is not null;
