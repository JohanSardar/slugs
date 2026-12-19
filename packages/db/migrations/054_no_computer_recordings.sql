-- Server-side Computer recording had no screen to turn it on or play it back.
drop table if exists recording_steps, recordings;
alter table computers drop column if exists recording, drop column if exists recording_days;
