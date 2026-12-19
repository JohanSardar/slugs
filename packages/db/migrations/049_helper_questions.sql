-- Helpers no longer ask their Rink questions, and a chat message no longer
-- answers a pending question. Stop the Helpers and relay turns still waiting
-- on one, then drop those questions and the relay ledger.
update runs r set state='stopped',lease=null,partial='',progress=null,updated=clock_timestamp()
  where (r.state not in ('done','failed','stopped') and r.delivery like '%/question/%')
     or (r.state='waiting' and exists (select from decisions d
           where d.run=r.id and d.revision=r.revision and d.kind='internal' and d.resolved is null));
delete from decisions where kind='internal';
drop table question_runs;
