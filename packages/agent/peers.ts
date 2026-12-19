import type { Query, Tx } from '../db/index.ts'
import { Problem } from '../db/index.ts'
import type { Job } from './work.ts'

export const relayInstruction =
  'Handle only this question. Use respond for a known answer. To keep it pending for the owner, use ask in Needs you. A response ends the wait.'

type Source = Pick<Job, 'rink' | 'chat'>

// A private contact receives the brief in its own chat. In a shared
// conversation the existing audience can collaborate there, and only there.
export function contacts(db: Query, from: Source) {
  return db.all<{ id: string; name: string }>(
    `select p.id,p.name from chats c join rinks r on r.id=$1 and r.id=any(c.members)
     join rinks p on p.id<>r.id and p.id=any(case when c.kind in ('main','chat') and not c.temporary
       then r.contacts else c.members end)
     where c.id=$2 order by p.created`,
    [from.rink, from.chat],
  )
}

async function destination(tx: Tx, from: Source, peer: string) {
  const row = await tx.first<{ id: string }>(
    `select target.id from chats c join rinks r on r.id=$1 and r.id=any(c.members)
     join chats target on $3=any(target.members) and
       case when c.kind in ('main','chat') and not c.temporary then
         target.kind='main' and $3=any(r.contacts)
       else target.id=c.id end
     where c.id=$2 and $3<>r.id for share of c,r,target`,
    [from.rink, from.chat, peer],
  )
  return row?.id
}

export async function peerChat(tx: Tx, from: Source, peer: string) {
  const chat = await destination(tx, from, peer)
  if (!chat)
    throw new Problem(
      'That Rink is outside this conversation’s audience and permitted contacts. Nothing was sent.',
      403,
    )
  return chat
}

// Both directions belong to the original requester's grant. Receiving a
// question or a report does not create a reverse contact.
export async function requireExchange(tx: Tx, requester: Source, source: Source) {
  if (requester.rink === source.rink && requester.chat === source.chat) return
  if ((await destination(tx, requester, source.rink)) !== source.chat)
    throw new Problem(
      'Peer contact is off. Nothing new was shared. Restore access in Setup to continue this exchange.',
      403,
    )
}

export async function checkReturn(tx: Tx, j: Job) {
  if (!j.payload.followup) return
  const source = await tx.one<Source>('select rink,chat from runs where id=$1', [j.parent])
  await requireExchange(tx, j, source)
}

// A queued private return only points back to the peer's record. Resolve it
// after checking the current grant, including when resuming after a restart.
export async function peerInput(tx: Tx, j: Job) {
  await checkReturn(tx, j)
  const tag = j.payload.peerReturn!
  if (tag !== 'result') {
    const decision = await tx.one(
      `select id,question from decisions where id=$1 and run=$2 and revision=$3 and kind='internal'`,
      [tag, j.parent, j.payload.revision],
    )
    return JSON.stringify({
      question: decision.question,
      decision: decision.id,
      instruction: relayInstruction,
    })
  }
  const row = await tx.one(
    `select r.result,v.verdict,v.details from runs r join reviews v on v.source=r.id and v.revision=r.revision
     where r.id=$1 and r.revision=$2 and r.state='done'`,
    [j.parent, j.payload.revision],
  )
  return JSON.stringify({
    report: row.result,
    independentReview: { verdict: row.verdict, details: row.details },
  })
}
