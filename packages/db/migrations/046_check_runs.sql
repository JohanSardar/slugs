-- Helpers no longer get a second model run that reviews their result.
-- A Helper that was waiting for its review keeps the result it already saved.
update runs set state='done',progress=null,updated=clock_timestamp() where state='checking';

delete from transcript where run in (select id from runs where kind='check');
delete from effects where run in (select id from runs where kind='check');
delete from decisions where run in (select id from runs where kind='check');
delete from contexts where run in (select id from runs where kind='check');
delete from revisions where run in (select id from runs where kind='check');
delete from deliveries where run in (select id from runs where kind='check');
update notices set run=null where run in (select id from runs where kind='check');
update versions set run=null,revision=null where run in (select id from runs where kind='check');
delete from events where run in (select id from runs where kind='check');
drop table reviews;
delete from runs where kind='check';

alter table runs drop constraint runs_kind_check;
alter table runs add constraint runs_kind_check check (kind in ('chat','helper','routine','peer'));
alter table runs drop constraint runs_state_check;
alter table runs add constraint runs_state_check
  check (state in ('queued','running','waiting','done','failed','stopped','paused'));
alter table rinks drop column check_model;
