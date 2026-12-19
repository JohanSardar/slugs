import type { Query } from '../db/index.ts'
import type { Job } from './work.ts'
import { command } from '../tools/remote.ts'

// Follow the Check's own durable parent edge. Check and author generations
// need not match: a resumed author keeps the receipts for this revision.
const source = `with receipts as (
  select e.*,r.rink,r.chat,r.payload->>'computer' selected,
    row_number() over(order by e.started,e.call) as ordinal
  from runs k join runs r on r.id=k.parent and r.root=k.root and r.rink=k.rink and r.chat=k.chat
  join chats h on h.id=r.chat and r.rink=any(h.members)
  join effects e on e.run=r.id and e.revision=r.revision
  where k.id=$1 and k.generation=$2 and k.kind='check' and k.state='running'
    and r.kind in ('helper','peer') and r.state='checking'
    and r.id=k.payload->>'source' and r.revision::text=k.payload->>'revision'
)`

// Failed calls can include unvalidated arguments. Only name known operations.
const operations = command.options.map((op) => op.shape.op.value)

export function evidence(db: Query, check: Job) {
  return db.all(
    `${source}
     select e.call,case when v.run=e.run and v.revision=e.revision then v.hash end hash,
       case when d.kind<>'approval' and e.state='delivered' then d.answer end answer,
       jsonb_strip_nulls(jsonb_build_object(
         'tool',e.tool,
         'state',case
           when d.kind='approval' and d.answer='decline' then 'declined'
           when e.receipt->>'isError'='true' and e.receipt#>>'{details,value,sent}'='false' then 'not_sent'
           when e.receipt->>'isError'='true' and e.receipt#>>'{details,value,unconfirmed}'='true' then 'unknown'
           when e.receipt->>'isError'='true' or e.state='error' then 'error'
           when d.kind='approval' then case
             when d.answer='approve' and d.resolved is not null and e.state='delivered'
               and e.receipt->'details' ? 'value' and not (e.receipt->'details' ? 'waiting') then 'done'
             when e.state='waiting' then 'waiting' else 'unknown' end
           when e.state in ('started','sending') or e.receipt is null then 'unknown'
           else e.state end,
         'approval',case when d.kind='approval' and d.answer in ('approve','decline') then d.answer end,
         'op',case when e.tool='computer' and e.args#>>'{request,op}'=any($3) then e.args#>>'{request,op}' end,
         'target',case when e.tool='computer' and e.args->>'target' in ('machine','computer') then e.args->>'target' end,
         'selected',case when e.tool='computer' and e.args->>'target'='computer' then e.args->>'id'=e.selected end,
         'receipt',case when e.tool='computer' and e.args#>>'{request,op}'='read' and e.state='done'
            and e.receipt->'details' ? 'readGrant' then e.ordinal end,
         'exitCode',case when e.tool='computer' and e.args#>>'{request,op}'='exec'
           and jsonb_typeof(e.receipt#>'{details,value,exitCode}')='number' then e.receipt#>'{details,value,exitCode}' end,
         'source',case when e.tool='read_file' and v.file is not null
           then jsonb_build_object('file',v.file,'version',v.version) end,
         'artifact',case when v.run=e.run and v.revision=e.revision and e.tool in ('save_file','computer','use')
           then jsonb_build_object('type','file','file',v.file,'version',v.version) end,
         'importReceipt',case when e.tool='use' and v.run=e.run and v.revision=e.revision
           and e.args->>'tool' in ('webdav_read','drive_download','gmail_attachment','graph_download')
           and e.receipt->'details' ? 'readGrant' then e.ordinal end,
         'latest',(select max(version) from versions where file=v.file)
       )) facts
     from receipts e
     left join decisions d on (d.run,d.revision,d.call)=(e.run,e.revision,e.call)
     left join versions v on e.state='done'
       and v.file=case when e.tool='read_file' then e.args->>'file' else e.receipt#>>'{details,part,file}' end
       and v.version::text=case when e.tool='read_file' then e.args->>'version' else e.receipt#>>'{details,part,version}' end
     order by e.ordinal`,
    [check.id, check.generation, operations],
  )
}

// Compare inside the Instance. Never replay the path or contents, and never
// reopen the remote file: its contents or the grant may have changed.
export async function compareRead(
  db: Query,
  check: Job,
  claim: { receipt: number; path: string; text: string },
) {
  const match = await db.first(
    `${source}
     select e.args->>'target' target,e.args->>'id' id,
       case e.receipt#>>'{details,value}'
         when $5 then 'exact'
         when $5 || chr(10) then 'exact plus LF'
         when $5 || chr(13) || chr(10) then 'exact plus CRLF'
         else 'different' end "recordedText"
     from receipts e
     where e.ordinal=$3 and e.tool='computer' and e.state='done'
       and e.args#>>'{request,op}'='read' and e.args#>>'{request,path}'=$4
       and jsonb_typeof(e.receipt#>'{details,value}')='string' and e.receipt->>'isError' is distinct from 'true'
       and case e.args->>'target'
          when 'computer' then exists (
            select from computers c where c.id=e.args->>'id' and (e.selected is null or c.id=e.selected)
              and c.location<>'unconfigured' and c.external is not null
              and (e.rink=c.owner or e.rink=any(c.members))
              and c.access_grants->>e.rink=e.receipt#>>'{details,readGrant}' for share)
          when 'machine' then exists (
            select from machines m where m.id=e.args->>'id' and m.grants ? e.rink
              and coalesce(m.grant_versions->>e.rink,m.version::text)=e.receipt#>>'{details,readGrant}' for share)
       end`,
    [check.id, check.generation, claim.receipt, claim.path, claim.text],
  )
  return match ?? { unavailable: 'No accessible text read for this receipt, path and revision.' }
}

// Check the claimed source without returning its path, account or provider data.
export async function compareImport(
  db: Query,
  check: Job,
  claim: { receipt: number; account: string; path?: string; google?: object; microsoft?: object },
) {
  const match = await db.first(
    `${source}
     select true as matched from receipts e
     join connections c on c.id=e.args->>'account' and connection_permission(c,e.rink,e.chat) is not null
       and coalesce(c.grant_versions->>e.rink,c.version::text)=e.receipt#>>'{details,readGrant}'
     join versions v on v.run=e.run and v.revision=e.revision
       and v.file=e.receipt#>>'{details,part,file}' and v.version::text=e.receipt#>>'{details,part,version}'
     where e.ordinal=$3 and e.tool='use' and e.state='done' and c.id=$4 and (
       (c.kind='webdav' and e.args->>'tool'='webdav_read' and $6::jsonb is null and $7::jsonb is null
         and e.args#>>'{args,path}'=$5 and e.args#>'{args,saveToLibrary}'='true'::jsonb)
       or (c.kind='google' and e.args->>'tool' in ('drive_download','gmail_attachment') and $5 is null
         and $7::jsonb is null and (e.receipt#>'{details,value,source}') - array['name','mime','bytes']=$6::jsonb)
       or (c.kind='microsoft' and e.args->>'tool'='graph_download' and $5 is null and $6::jsonb is null
         and (e.receipt#>'{details,value,source}') - array['name','mime','bytes']=$7::jsonb))
     for share of c`,
    [
      check.id,
      check.generation,
      claim.receipt,
      claim.account,
      claim.path,
      claim.google,
      claim.microsoft,
    ],
  )
  return match ?? { unavailable: 'No matching import with current access.' }
}
