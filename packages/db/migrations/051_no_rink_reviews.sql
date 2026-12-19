-- Creating a Rink no longer waits for a review card. Stop work still waiting on one.
update runs r set state='stopped',lease=null,partial='',updated=clock_timestamp()
  where r.state='waiting' and exists (
    select from decisions d where d.run=r.id and d.revision=r.revision and d.resolved is null
      and d.action->>'target'='rink');
update decisions set resolved=clock_timestamp(),answer='superseded'
  where resolved is null and action->>'target'='rink';
