-- Let in-flight SELECT FOR UPDATE claims finish their writes before changing lanes.
lock table runs in exclusive mode;

-- Keep the first lease if an old worker already started competing checks.
-- Other owners lose their write guard and resume from their original transcript.
with owners as (
  select id,row_number() over (partition by payload->>'routine' order by seq) as position
  from runs where kind='routine' and state='running' and payload->>'routine' is not null
)
update runs set state='queued',lease=null where id in (select id from owners where position>1);

update runs set lane='routine/' || (payload->>'routine')
  where kind='routine' and state not in ('done','stopped') and payload->>'routine' is not null;

-- Existing quiet checks recorded their reason only in the successful tool call.
with quiet as (
  select distinct on (run,revision) run,revision,args->>'reason' reason
  from effects where tool='stay_quiet' and state='done'
  order by run,revision,finished desc,call desc
)
update runs r set result=q.reason from quiet q
  where r.id=q.run and r.revision=q.revision and r.kind='routine' and r.state='done'
    and r.result is null and not exists(select from deliveries d where d.run=r.id and d.revision=r.revision);

create index routine_completions on runs ((payload->>'routine'),updated desc,seq desc)
  where kind='routine' and state='done';
