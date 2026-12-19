-- A scheduled message keeps the choices made in its composer. A removed
-- Computer stays unavailable until the owner chooses a new one.
alter table routines add column computer text, add column model text, add column effort text;
