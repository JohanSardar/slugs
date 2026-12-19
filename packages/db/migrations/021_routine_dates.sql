-- A date range limits automatic checks. It never toggles the owner's switch.
alter table routines
  add column starts_at timestamptz,
  add column ends_at timestamptz,
  add column version integer not null default 1,
  add column spent_at timestamptz,
  add check (starts_at < ends_at),
  add check (trigger not like 'once:%' or (starts_at is null and ends_at is null));

-- A Rink copy omits run internals and the occurrence ledger. Keep the spent
-- instant of an existing one-shot even if the recipient imports it paused.
update routines r set spent_at=o.occurrence::timestamptz
from occurrences o join runs j on j.id=o.run
where o.routine=r.id and r.trigger like 'once:%'
  and j.payload->>'routineTrigger'=r.trigger and j.payload->>'scheduleZone'=r.zone
  and o.occurrence ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T';
