import { effectOutcome } from '../db/effects.ts'
import type { Tx } from '../db/index.ts'
import type { Job } from './work.ts'

// The saved grant must still be valid when an earlier receipt is used.
// d and e are its decision and effect. $2 is the Rink, $4 its selected Computer.
export const receiptAvailable = `case when d.action->>'target'='rink' then true
 when d.action->>'target'='computer' or e.tool='harness' then
   exists(select from computers c where c.id=coalesce(d.action->>'account',e.args->>'id')
     and ($4::text is null or c.id=$4)
     and c.access_grants->>$2=coalesce(d.action->>'grant',e.receipt#>>'{details,session,access}')
     and (e.tool<>'harness' or exists(
       select from harness_grants g where g.computer=c.id and g.rink=$2
         and g.id=coalesce(d.action#>>'{harness,grant}',e.receipt#>>'{details,session,grant}') for share)) for share)
 when d.action->>'target'='machine' then
   exists(select from machines x where x.id=d.action->>'account' and x.grants ? $2
     and coalesce(x.grant_versions->>$2,x.version::text)=d.action->>'version' for share)
 else exists(select from connections x where x.id=coalesce(d.action->>'account',e.args->>'account')
     and connection_permission(x,$2,(select chat from runs where id=e.run)) is not null
     and coalesce(x.grant_versions->>$2,x.version::text)=coalesce(d.action->>'version',e.write_grant::text) for share)
end`

// Scope to actions in this conversation. Record the owner's decision separately
// from the result. Search provider data only while its original grant is current.
export function approvalReceipts(tx: Tx, j: Job, q: string) {
  return tx.all(
    `with records as (
       select coalesce(d.id,case when e.write_grant is not null then e.call else e.receipt#>>'{details,value,resume}' end) id,
         e.run,e.revision,coalesce(d.resolved,e.finished) resolved,d.answer,e.tool,d.question,m.body,
         d.id is not null as reviewed,
         ${effectOutcome} as outcome,
         ${receiptAvailable} available,
         case when e.tool='harness' and e.receipt#>>'{details,value,resume}' is not null
             and r.kind='chat' and r.origin is not null and r.parent is null then
           e.receipt#>'{details,value}' || jsonb_build_object('prompt',e.args->>'prompt')
           else e.receipt#>'{details,value}' end as result
       from effects e left join decisions d using(run,revision,call)
         join runs r on e.run=r.id left join messages m on m.id=r.origin and m.chat=r.chat
       where r.chat=$1 and r.rink=$2 and (
         (d.kind='approval' and d.resolved is not null) or
         (d.id is null and e.write_grant is not null) or
         (d.id is null and r.kind='chat' and r.origin is not null and r.parent is null
           and e.tool='harness' and e.state='done' and e.receipt#>>'{details,value,resume}' is not null))
     )
     select id,run,revision,resolved,answer,tool,outcome,
       case when available then question end question,
       case when available then result when result is not null
         then jsonb_build_object('unavailable','This request no longer has the original access to the result.') end as result
     from records where (reviewed or available) and strpos(lower(concat_ws(' ',id,run,body,tool,outcome,
       case when available then concat_ws(' ',question,result::text) end)),$3)>0
     order by resolved desc`,
    [j.chat, j.rink, q, j.payload.computer],
  )
}
