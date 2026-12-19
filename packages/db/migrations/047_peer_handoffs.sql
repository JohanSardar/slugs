-- Rinks no longer hand work to each other. Earlier handoffs stay in history
-- as finished work of the Rink that did them; unfinished ones stop.
update decisions set resolved=clock_timestamp(),answer='superseded'
  where resolved is null and run in (select id from runs where kind='peer');
update runs set state='stopped',lease=null,partial='',progress=null,updated=clock_timestamp()
  where kind='peer' and state in ('queued','running','waiting','paused');
update runs set kind='helper' where kind='peer';
alter table runs drop constraint runs_kind_check;
alter table runs add constraint runs_kind_check check (kind in ('chat','helper','routine'));
alter table rinks drop column contacts;
-- Saved profile versions can be restored. Keep only settings that still exist.
update config_history set data=data-'contacts'-'check_model';
