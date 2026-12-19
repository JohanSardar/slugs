-- Keep permission edits independent of wake, sleep and control changes.
alter table computers add column settings_version integer not null default 1;
