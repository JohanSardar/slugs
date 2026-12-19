-- Chat turns and Routines no longer wait for their Helpers to finish; each
-- Helper reports back on its own. Work parked waiting for Helpers stops.
update runs r set state='stopped',lease=null,partial='',progress=null,updated=clock_timestamp()
  where r.state='waiting' and r.kind in ('chat','routine') and not exists (
    select from decisions d where d.run=r.id and d.revision=r.revision and d.resolved is null);
