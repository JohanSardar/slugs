import type { Chat, Message, Part, Run, Rink, Submission, RunAction } from '../contracts/index.ts'
import { ReviewRequired } from '../access/handoff.ts'
import { canLinkQuote } from '../contracts/quotes.ts'
import { requireComputer } from '../db/workspace.ts'
import { checkReturn, requireExchange } from './peers.ts'
import { recordReview } from './review.ts'
import { joinedReady, type JoinedWork } from './joins.ts'
import { id, digest, Problem, type DB, type Tx } from '../db/index.ts'

export type Job = Run & {
  lane: string
  delivery: string | null
  input: string
  generation: number
  consumed: number
  joined?: JoinedWork[]
  request_digest: string | null
  payload: {
    routing?: boolean
    ownerZone?: string
    computer?: string
    previous?: string
    source?: string
    revision?: number
    context?: string
    occurrence?: string
    scheduleZone?: string
    routineTrigger?: string
    routine?: string
    followup?: boolean
    peerReturn?: string
    joinedQuestion?: string
    delegatedBy?: string
    joinRevision?: number
    fork?: boolean
    files?: { file: string; version: number }[]
    refs?: string[]
    report?: string
    originChat?: string
  }
}
// A completed delegation and a question from a Helper use different deliveries.
// Only the completed result may already have been shared in chat.
export function returnedResult(j: Job) {
  return (
    !!j.payload.followup &&
    j.delivery === [j.payload.source, j.payload.revision, 'result'].join('/')
  )
}

type Enqueue = {
  chat: string
  rink: string
  kind: Run['kind']
  title: string
  input: string
  origin?: string | null
  model?: string | null
  effort?: string | null
  payload?: Job['payload']
  delivery?: string
  fingerprint?: string | null
}
export async function enqueue(tx: Tx, next: Enqueue, parent?: Job) {
  const key = id()
  const lane = next.kind === 'chat' && !next.payload?.routing ? next.chat + '/' + next.rink : key
  const row = await tx.one<Job>(
    `insert into runs(id,chat,rink,kind,lane,title,input,origin,model,effort,payload,parent,root,delivery,request_digest,progress)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,case when $4='helper' then $6 end) returning *`,
    [
      key,
      next.chat,
      next.rink,
      next.kind,
      lane,
      next.title,
      next.input,
      next.origin,
      next.model,
      next.effort,
      {
        computer: parent?.payload.computer,
        ownerZone: parent?.payload.ownerZone ?? parent?.payload.scheduleZone,
        ...next.payload,
      },
      parent?.id,
      parent?.root ?? key,
      next.delivery,
      next.fingerprint,
    ],
  )
  tx.emit('run.queued', row, { kind: row.kind, parent: row.parent, root: row.root })
  return row
}
async function checkParts(tx: Tx, c: Chat, parts: Part[] = []) {
  for (const p of parts) {
    if (p.type === 'mention' && !c.members.includes(p.rink))
      throw new Problem('Choose a Rink in this conversation')
    if (p.type === 'file') {
      const found = await tx.first(
        `select 1 from versions v join files f on v.file=f.id
         where f.id=$1 and v.version=$2::bigint and (f.chat=$3 or (f.rink=any($4) and $5
         and (select kind in ('main','chat') and not temporary from chats where id=f.chat)))
         for share of f`,
        [
          p.file,
          p.version,
          c.id,
          c.members,
          !c.temporary && (c.kind === 'chat' || c.kind === 'main'),
        ],
      )
      if (!found) throw new Problem('This attachment is unavailable in this conversation.', 404)
    }
    if (p.type === 'quote') {
      const source = await tx.one<Chat>(
        'select c.* from chats c join messages m on m.chat=c.id where m.id=$1 for share of c',
        [p.message],
      )
      if (!canLinkQuote(source, c))
        throw new Problem(
          'This citation belongs to a different audience or a private chat. Copy the text you want to share.',
        )
    }
  }
}
export async function admit(tx: Tx, s: Submission) {
  const c = await tx.one<Chat>('select * from chats where id=$1 for share', [s.chat])
  const reply = s.reply
    ? await tx.one<Pick<Message, 'rink' | 'parts'>>(
        'select rink,parts from messages where id=$1 and chat=$2',
        [s.reply, c.id],
      )
    : undefined
  if (s.choice) {
    const card = reply?.parts[s.choice.part]
    if (card?.type !== 'choice' || card.options[s.choice.option] !== s.body)
      throw new Problem('That option is not part of this question')
  }
  const mentioned = s.parts?.flatMap((p) => (p.type === 'mention' ? [p.rink] : [])) ?? []
  const targets = [
    ...new Set(
      s.targets?.length
        ? s.targets
        : mentioned.length
          ? mentioned
          : reply?.rink && c.members.includes(reply.rink)
            ? [reply.rink]
            : c.members.length === 1
              ? c.members
              : [],
    ),
  ]
  if (targets.some((k) => !c.members.includes(k)))
    throw new Problem('Choose a Rink in this conversation')
  if (!s.body.trim() && !s.parts?.length) throw new Problem('Write a message or attach a file')
  const requestDigest = (recipients: string[]) =>
    digest(
      JSON.stringify([
        s.chat,
        s.body,
        s.parts ?? [],
        s.reply,
        recipients,
        s.model,
        s.effort,
        ...(s.choice ? [s.choice] : []),
        ...(s.computer ? [{ computer: s.computer }] : []),
        ...(s.zone ? [{ zone: s.zone }] : []),
      ]),
    )
  // Version the receipt so a retry of a pre-routing broadcast can still find
  // its original runs without treating a new explicit roster as automatic.
  const fingerprint = '2:' + requestDigest(targets)
  const msg = await tx.first(
    `insert into messages(id,chat,role,body,parts,reply,choice) values($1,$2,'user',$3,$4,$5,$6)
      on conflict(id) do nothing returning seq`,
    [s.id, s.chat, s.body, JSON.stringify(s.parts ?? []), s.reply, s.choice],
  )
  if (!msg) {
    const original = await tx.one(
      'select chat,body,run,(select request_digest from runs where origin=$1 and parent is null limit 1) fingerprint from messages where id=$1 and role=$2',
      [s.id, 'user'],
    )
    if (
      original.run ||
      original.chat !== s.chat ||
      original.body !== s.body ||
      (original.fingerprint &&
        original.fingerprint !== fingerprint &&
        original.fingerprint !== requestDigest(targets.length ? targets : c.members))
    )
      throw new Problem('This message ID is already in use', 409)
    // An exact retry returns only the original work IDs. It does not
    // attach the file again, even if the owner has since deleted it.
    await checkParts(
      tx,
      c,
      original.fingerprint ? s.parts?.filter((p) => p.type !== 'file') : s.parts,
    )
    return tx.all<{ id: string }>(
      'select id from runs where origin=$1 and parent is null order by seq',
      [s.id],
    )
  }
  await checkParts(tx, c, s.parts)
  if (s.computer) await requireComputer(tx, s.computer, targets.length ? targets : c.members)
  tx.emit('message.created', { chat: c.id }, { message: s.id })
  const jobs = []
  // A Group's first member supplies the model shown in the composer. Pick
  // the actual recipient in the worker, outside the admission transaction.
  for (const rink of targets.length ? targets : [c.members[0]]) {
    const j = await enqueue(tx, {
      chat: c.id,
      rink,
      kind: 'chat',
      title: c.title,
      origin: s.id,
      input: s.body,
      model: s.model,
      effort: s.effort,
      payload: {
        computer: s.computer,
        ownerZone: s.zone,
        routing: targets.length ? undefined : true,
      },
      fingerprint,
    })
    jobs.push({ id: j.id })
  }
  return jobs
}

// The lease only recovers disconnected workers. Correctness comes from the generation in every write.
export const leaseMs = 30000
export const leaseSql = `clock_timestamp()+interval '${leaseMs} milliseconds'`
// Routing a Group request can claim a generation before its first chat turn.
// Use the transcript to distinguish a new request from a continuation.
const freshMessage = `r.kind='chat' and r.origin is not null and r.parent is null
  and not exists (select from transcript where run=r.id)`

export async function yieldToOwner(db: DB, j: Job) {
  if (j.kind !== 'chat') return false
  return db.tx(async (tx) => {
    const live = await guard(tx, j)
    if (
      live.lane !== j.id &&
      !(await tx.first(
        `select from runs r where r.lane=$1 and r.state='queued' and ${freshMessage} limit 1`,
        [j.lane],
      ))
    )
      return false
    await transition(tx, j, 'queued')
    return true
  })
}

export async function claim(db: DB) {
  return db.tx(async (tx) => {
    // Serialize admission, never execution. This also resolves the empty lane race across processes.
    await tx.all('select pg_advisory_xact_lock(76231,3)')
    const j = await tx.first<Job & { occupied: string | null }>(`
      select r.*,busy.id occupied from runs r left join runs busy on
        busy.lane=r.lane and busy.id<>r.id and (busy.state='running' or
          -- A Routine's next occurrence waits for the previous one's delegated work.
          (r.kind='routine' and r.state='queued' and busy.state='waiting' and busy.seq<r.seq))
      where (r.state='running' and r.lease<clock_timestamp()) or
        ((r.state='queued' or (${joinedReady})) and (busy.id is null or
          (${freshMessage} and exists (select from effects e where e.run=busy.id
            and e.revision=busy.revision and e.state='sending'))))
      order by case when ${freshMessage} then 0 when r.kind='chat' and r.parent is null then 1 when r.kind='chat' then 2 else 3 end,r.seq
      limit 1 for update of r skip locked`)
    if (!j) return
    // A dispatched tool keeps its own lease and receipt. Lend the conversation
    // to the new message, then resume the caller there after the tool returns.
    if (j.occupied) {
      const loan = await tx.first(
        `update runs set lane=id where id=$1 and lane=$2 and state='running'
         and exists (select from effects e where e.run=runs.id and e.revision=runs.revision and e.state='sending')
         returning id`,
        [j.occupied, j.lane],
      )
      if (!loan) return
    }
    const owned = await tx.one<Job>(
      `update runs set state='running',generation=generation+1,lease=${leaseSql},
      partial='',progress=case when state='waiting' then null else progress end,
      updated=clock_timestamp() where id=$1 returning *`,
      [j.id],
    )
    tx.emit(j.state === 'running' ? 'run.recovered' : 'run.started', owned, {
      generation: owned.generation,
      revision: owned.revision,
    })
    return owned
  })
}
export class Stale extends Error {}
export async function lockRun(tx: Tx, j: Job) {
  const live = await tx.first<Job>(
    `select * from runs where id=$1 and state='running' and generation=$2 and revision=$3 and lease>clock_timestamp() for update`,
    [j.id, j.generation, j.revision],
  )
  if (!live) throw new Stale('Run has moved on')
  return live
}
export async function guard(tx: Tx, j: Job) {
  const live = await lockRun(tx, j)
  await checkAccess(tx, live, j.joined)
  return live
}
export async function checkAccess(tx: Tx, j: Job, joined = j.joined) {
  await checkReturn(tx, j)
  for (const child of joined ?? [])
    if (child.kind === 'peer' && (j.kind === 'check' || child.requestedByRevision === j.revision))
      await requireExchange(tx, j, child)
}
// A delayed send still belongs to this Run and its current mode. Keep the
// shared mode lock only until the request is handed to the socket.
export async function guardSend(tx: Tx, j: Job, unreviewedWrite: boolean) {
  await guard(tx, j)
  if (
    unreviewedWrite &&
    (await tx.one('select mode from rinks where id=$1 for share', [j.rink])).mode === 'ask'
  )
    throw new ReviewRequired()
}
export async function transition(
  tx: Tx,
  j: Job,
  state: Run['state'],
  details: { result?: string; error?: string; progress?: string } = {},
) {
  await tx.all(
    `update runs set state=$2,lease=null,partial='',updated=clock_timestamp(),result=$3,error=$4,progress=$5,
       lane=case when kind='chat' and not (payload ? 'routing') then chat||'/'||rink else lane end
     where id=$1`,
    [j.id, state, details.result, details.error, details.progress],
  )
  tx.emit('run.' + state, j, { revision: j.revision, progress: details.progress })
}
export async function notify(tx: Tx, j: Job, title: string, body: string) {
  const key = id()
  await tx.all('insert into notices(id,chat,run,title,body) values($1,$2,$3,$4,$5)', [
    key,
    j.chat,
    j.id,
    title,
    body,
  ])
  tx.emit('notice.created', j, { notice: key })
}
export async function redirect(
  tx: Tx,
  key: string,
  action: RunAction,
  {
    instruction: input,
    by,
    title,
    revision,
    message,
  }: {
    instruction?: string
    by?: Job
    title?: string
    revision?: number
    message?: Pick<Submission, 'id' | 'chat' | 'parts'>
  } = {},
): Promise<void> {
  // Stop and Retry both lock the author first. A failed Check can only
  // certify the revision still waiting for that review.
  if (action === 'stop' || action === 'retry') {
    const check = await tx.first(
      "select parent,payload from runs where id=$1 and kind='check' and state not in ('done','stopped')",
      [key],
    )
    if (check) {
      const source = await tx.one<Job>('select * from runs where id=$1 for update', [check.parent])
      const current = source.revision === check.payload.revision && source.state === 'checking'
      if (action === 'stop' && current) return await redirect(tx, source.id, 'stop')
      if (action === 'retry' && !current)
        throw new Problem('That work changed or stopped. Open its latest activity.', 409)
    }
  }
  const j = await tx.one<Job>('select * from runs where id=$1 for update', [key])
  if (message) {
    if (message.chat !== j.chat)
      throw new Problem('This work belongs to another conversation.', 409)
    // A second device or a lost response may repeat a committed correction
    // after the Run has moved on. Only the same request has this receipt.
    const applied = await tx.first(
      `select 1 from messages m join revisions v on v.message=m.id and v.run=m.run
       where m.id=$1 and m.run=$2 and v.revision=$3::bigint and m.body=$4 and m.parts=$5::jsonb`,
      [message.id, key, revision! + 1, input, JSON.stringify(message.parts ?? [])],
    )
    if (applied) return
  }
  if (revision !== undefined && j.revision !== revision)
    throw new Problem(
      'This work has changed. Review the latest instructions before updating it.',
      409,
    )
  if (action === 'stop' && j.state === 'stopped') return
  if (
    (action === 'pause' && !['queued', 'running'].includes(j.state)) ||
    (action === 'resume' && j.state !== 'paused') ||
    (action === 'retry' && j.state !== 'failed') ||
    ((action === 'steer' || action === 'stop') && ['done', 'stopped'].includes(j.state))
  )
    throw new Problem('That work has changed. Open its latest activity.', 409)
  if (action === 'steer') {
    if (!input?.trim() && !message?.parts?.length) throw new Problem('Add the change to make')
    if (message?.parts?.length)
      await checkParts(
        tx,
        await tx.one<Chat>('select * from chats where id=$1 for share', [j.chat]),
        message.parts,
      )
    if (j.kind === 'check') throw new Problem('Redirect the work under review instead')
    j.revision++
    const rename = title && title !== j.title ? { previousTitle: j.title, title } : undefined
    await tx.all('update runs set revision=$2,title=$3 where id=$1', [
      key,
      j.revision,
      title ?? j.title,
    ])
    const msg = by ? null : (message?.id ?? id())
    if (msg) {
      const created = await tx.first(
        `insert into messages(id,chat,role,body,run,parts) values($1,$2,'user',$3,$4,$5)
          on conflict(id) do nothing returning id`,
        [msg, j.chat, input, key, JSON.stringify(message?.parts ?? [])],
      )
      if (!created) throw new Problem('This message ID is already in use', 409)
      tx.emit('message.created', j, { message: msg })
    }
    await tx.all('insert into revisions(run,revision,instruction,message) values($1,$2,$3,$4)', [
      key,
      j.revision,
      input,
      msg,
    ])
    tx.emit('run.steered', j, { revision: j.revision, by: by?.id, ...rename })
  }
  if (action === 'stop' || action === 'steer') {
    // Lock authors before their Checks. Each level needs a fresh snapshot:
    // a worker we waited on can have just committed another child.
    const family: string[] = []
    let parents = [key]
    while (parents.length) {
      const next = await tx.all<{ id: string }>(
        `select id from runs where parent=any($1)
          and ($2::boolean or kind='check' or payload->>'followup'='true')
          order by seq for update`,
        [parents, action === 'stop' || family.length > 0],
      )
      parents = next.map((row) => row.id)
      family.push(...parents)
    }
    const children = await tx.all<Job>(
      `update runs set state='stopped',lease=null,partial='',progress=null,updated=now()
       where id=any($1) and (state in('queued','running','waiting','paused','checking')
         or (kind='check' and state='failed')) returning *`,
      [family],
    )
    for (const row of children) {
      tx.emit('run.stopped', row, { source: key })
    }
    const affected = [key, ...children.map((c) => c.id)]
    const resolved = await tx.all(
      "update decisions set resolved=now(),answer='superseded' where run=any($1) and resolved is null returning id,run",
      [affected],
    )
    for (const decision of resolved)
      tx.emit('decision.superseded', { id: decision.run }, { decision: decision.id })
  }
  // A call already dispatched by this chat turn can still provide its receipt.
  // The new revision fences every further step. Stop and Pause still interrupt.
  if (action === 'steer' && j.kind === 'chat' && !j.payload.routing && j.state === 'running') {
    if (j.lane === j.id) return
    if (
      await tx.first(
        `update runs set lane=id where id=$1 and exists
        (select from effects where run=$1 and revision=$2 and state='sending') returning id`,
        [j.id, j.revision - 1],
      )
    )
      return
  }
  await transition(tx, j, action === 'pause' ? 'paused' : action === 'stop' ? 'stopped' : 'queued')
}
export async function publish(tx: Tx, j: Job, body: string, parts: Part[] = []) {
  if (!body && !parts.length) return
  const key = id()
  await tx.all(
    `insert into messages(id,chat,rink,role,body,parts,reply,run) values($1,$2,$3,'assistant',$4,$5,$6,$7)`,
    [key, j.chat, j.rink, body, JSON.stringify(parts), j.origin, j.id],
  )
  await tx.all('insert into deliveries(run,revision,message) values($1,$2,$3)', [
    j.id,
    j.revision,
    key,
  ])
  tx.emit('message.created', j, { message: key })
}
export async function returnToRink(tx: Tx, j: Job, message: string, tag: string) {
  const parent = await tx.one<Job>('select * from runs where id=$1', [j.parent])
  if (parent.state === 'stopped') return
  const owner = parent.rink
  const remote = j.chat !== parent.chat
  if (remote && tag !== 'result') await requireExchange(tx, parent, j)
  return enqueue(
    tx,
    {
      kind: 'chat',
      chat: parent.chat,
      rink: owner,
      title: j.title,
      input: remote ? '' : message,
      // A follow-up in the requesting chat keeps that turn's model and effort.
      ...(parent.kind === 'chat' ? { model: parent.model, effort: parent.effort } : {}),
      payload: {
        source: j.id,
        revision: j.revision,
        followup: true,
        joinedQuestion:
          j.payload.joinRevision && tag.startsWith('question/')
            ? tag.slice('question/'.length)
            : undefined,
        peerReturn: remote ? tag.replace('question/', '') : undefined,
      },
      delivery: [j.id, j.revision, tag].join('/'),
    },
    j,
  )
}
export async function complete(tx: Tx, j: Job, answer: string, parts: Part[], profile: Rink) {
  await guard(tx, j)
  if (j.kind === 'helper' || j.kind === 'peer') {
    await transition(tx, j, 'checking', { result: answer, progress: 'Reviewing the result' })
    await enqueue(
      tx,
      {
        kind: 'check',
        title: j.title,
        rink: j.rink,
        chat: j.chat,
        input: j.input,
        model: profile.check_model,
        payload: { source: j.id, revision: j.revision, report: answer },
      },
      j,
    )
  } else if (j.kind === 'check') {
    const parent = await tx.one<Job>('select * from runs where id=$1 for update', [j.parent])
    if (parent.state !== 'checking' || parent.revision !== j.payload.revision) throw new Stale()
    const review = await recordReview(tx, j, parent, answer)
    await transition(tx, j, 'done', { result: review.details })
    await transition(tx, parent, 'done', { result: parent.result ?? '' })
    if (
      parent.kind === 'peer' &&
      (!parent.payload.joinRevision ||
        parent.chat !== (await tx.one('select chat from runs where id=$1', [parent.parent])).chat)
    ) {
      const submitted = await tx.all<{ part: Part }>(
        "select receipt->'details'->'part' part from effects where run=$1 and revision=$2 and receipt->'details'->'part' is not null order by started",
        [parent.id, parent.revision],
      )
      await publish(tx, parent, parent.result ?? '', [
        ...submitted.map((row) => row.part),
        ...parts,
      ])
    }
    if (!parent.payload.joinRevision)
      await returnToRink(
        tx,
        parent,
        JSON.stringify({ report: parent.result, independentReview: review }),
        'result',
      )
  } else {
    await publish(tx, j, answer, parts)
    await transition(tx, j, 'done', { result: answer })
    if ((j.payload.followup || j.kind === 'routine') && answer) await notify(tx, j, j.title, answer)
  }
}
