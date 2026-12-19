-- Live Activity shows the step a run is on; the progress note and its tool are gone.
delete from events where kind='run.progress';
alter table runs drop column progress;
