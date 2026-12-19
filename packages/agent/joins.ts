import type { Part, Run } from '../contracts/index.ts'
import type { Query } from '../db/index.ts'
import type { Job } from './work.ts'

export const canWait = (j: Job) => j.kind === 'routine' || !!j.payload.joinRevision

const settled = `c.state in ('done','stopped','failed')`

// Every committed return wakes claim via the ordinary event notification.
// Select the parent under normal lane and generation rules. No child needs
// to take a parent lock in reverse order to Stop, or know if it finished last.
export const joinedReady = `r.state='waiting' and (r.kind='routine' or r.payload ? 'joinRevision')
  and exists (select 1 from runs c
    where c.parent=r.id and c.payload->>'joinRevision'=r.revision::text having bool_and(${settled}))
  and not exists (select from decisions d where d.run=r.id and d.revision=r.revision and d.resolved is null)`

export type JoinedWork = Pick<Run, 'id' | 'chat' | 'rink' | 'kind'> & {
  requestedByRevision: number
  pending: boolean
  attachedFiles: Part[] | null
}

// Rebuild from the direct edges on each claim. Use the same snapshot for
// readiness and context, even if a child returns during worker recovery.
// Show earlier jobs for reselection, but only load the selected reports.
export async function joinedWork(db: Query, j: Job, peers: Set<string>) {
  if (!canWait(j)) return
  const rows = await db.all<JoinedWork>(
    `select c.id,c.title,c.chat,c.rink,c.kind,c.revision,c.payload->'joinRevision' "requestedByRevision",
      c.payload->>'joinRevision'=$2::text and not (${settled}) pending,c.state,
      case when c.state='done' and c.payload->>'joinRevision'=$2::text then c.result end report,
      case when c.state='done' and c.chat=$3 and c.payload->>'joinRevision'=$2::text then (
        with recursive local_work as (
          select c.id,c.revision
          union all
          select h.id,h.revision from local_work p join runs h on h.parent=p.id
            and h.payload->>'joinRevision'=p.revision::text and h.state='done' and h.chat=$3
        )
        select jsonb_agg(e.receipt#>'{details,part}') from local_work h
          join effects e on e.run=h.id and e.revision=h.revision
          where e.receipt#>>'{details,part,type}'='file')
      end "attachedFiles"
      from runs c
      where c.parent=$1 and c.payload ? 'joinRevision' order by c.seq`,
    [j.id, j.revision, j.chat],
  )
  // A correction can drop a revoked peer. Current returns still require the
  // original exchange grant on every use, including retries and publication.
  return rows.filter(
    (c) => c.kind !== 'peer' || c.requestedByRevision === j.revision || peers.has(c.rink),
  )
}
