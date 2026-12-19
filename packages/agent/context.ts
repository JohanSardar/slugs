import { CronDate } from 'cron-parser'
import { evidence } from './evidence.ts'
import { contacts, peerInput } from './peers.ts'
import { joinedWork } from './joins.ts'
import { relaySource } from './decisions.ts'
import { readable } from './memory.ts'
import { instructions } from '../contracts/instructions.ts'
import { routineContext } from '../routines/index.ts'
import type { Message as PiMessage, UserMessage } from '@earendil-works/pi-ai'
import { journal } from '../contracts/journal.ts'
import type { Chat, Rink, Message, Decision } from '../contracts/index.ts'
import type { Job } from './work.ts'
import { desktopRun, type DB, Problem } from '../db/index.ts'
import { allowed } from '../tools/connections.ts'
import { capabilityContext } from '../tools/capabilities.ts'
import { savedSessions } from '../harnesses/session.ts'
import { readFileVersion } from '../library/index.ts'

export const user = (content: UserMessage['content']): UserMessage => ({
  role: 'user',
  content,
  timestamp: Date.now(),
})
type Media = Exclude<UserMessage['content'], string>
async function references(db: DB, j: Job, parts: Message['parts'], media: Media) {
  let text = ''
  for (const part of parts) {
    if (part.type === 'file') {
      const f = await db
        .tx((tx) => readFileVersion(tx, part, j, true))
        .catch((error) => {
          if (error instanceof Problem && error.status === 404) return
          throw error
        })
      // Deletion can happen while queued or waiting for approval. Keep
      // the owner's request and the exact reference without substituting a copy.
      if (!f) {
        text += '\nLibrary attachment unavailable in this conversation: ' + JSON.stringify(part)
        continue
      }
      text += '\nAttached ' + JSON.stringify({ ...part, name: f.name, mime: f.mime })
      if (f.mime.startsWith('image/'))
        media.push({
          type: 'image',
          mimeType: f.mime,
          data: Buffer.from(f.bytes).toString('base64'),
        })
    } else text += '\nReference ' + JSON.stringify(part)
  }
  return text
}

function revisions(db: DB, j: Job, source: string, after = 1) {
  return db.all<{ revision: number; instruction: string; parts: Message['parts'] | null }>(
    `select v.revision,v.instruction,m.parts from revisions v
      left join messages m on m.id=v.message and m.chat=$2
      where v.run=(select case when chat<>$2 then parent else id end from runs where id=$1)
        and v.revision>$3 order by v.revision`,
    [source, j.chat, after],
  )
}

async function updated(
  db: DB,
  j: Job,
  changes: Awaited<ReturnType<typeof revisions>>,
  media: Media,
) {
  let body = ''
  for (const change of changes) {
    // Only an owner's steer stores a message in this chat. A Rink's steer has none.
    body +=
      '\nRevision ' +
      change.revision +
      (change.parts ? ' from the owner' : '') +
      '\n' +
      change.instruction
    if (change.parts) body += await references(db, j, change.parts, media)
  }
  return body
}

// A brief is the Rink's paraphrase. Give the Check the owner's own words in
// this conversation: the message that started the work, and the owner
// messages that steered it directly or through the Rink. Stop at another
// conversation, so a peer still receives only the title and brief.
async function ownerWords(db: DB, j: Job, media: Media) {
  const chain = await db.all<{ id: string; origin: string | null }>(
    `with recursive chain as (
       select id,parent,origin,0 depth from runs where id=$1 and chat=$2
       union all
       select r.id,r.parent,r.origin,c.depth+1 from chain c join runs r on r.id=c.parent and r.chat=$2
       where c.origin is null
     ) select id,origin from chain order by depth`,
    [j.parent, j.chat],
  )
  const origin = chain.at(-1)?.origin
  const words = await db.all<Message & { revision: number | null; reviewed: boolean }>(
    `select m.*,v.revision,v.run=$4 reviewed from messages m
       left join revisions v on v.message=m.id and v.run=any($3)
     where m.chat=$2 and m.role='user' and (m.id=$1 or v.run=any($3) or m.id in (
       select s.origin from effects e join runs s on s.id=e.run
        where e.tool='manage' and e.state='done' and e.args->>'action'='steer' and e.args->>'run'=any($3)))
     order by m.seq`,
    [origin, j.chat, chain.map((c) => c.id), j.parent],
  )
  let text = ''
  for (const m of words) {
    // The reviewed run's own owner revisions already appear below as revisions.
    if (m.reviewed) continue
    const reply =
      m.reply &&
      (await db.first<Pick<Message, 'id' | 'body'>>(
        'select id,body from messages where id=$1 and chat=$2',
        [m.reply, j.chat],
      ))
    text +=
      '\n' +
      (m.id === origin ? 'Owner request ' : 'Owner correction ') +
      JSON.stringify({
        id: m.id,
        text: m.body,
        replyingTo: reply ? { id: reply.id, text: reply.body } : undefined,
      })
    text += await references(db, j, m.parts, media)
  }
  return text
}

// Prepared outside the lock. Resume saves this turn and advances consumed
// together, after guarding the same generation and revision.
export async function corrections(db: DB, j: Job) {
  if (j.revision <= Math.max(j.consumed, 1)) return
  const media: Media = []
  const edits = await revisions(db, j, j.id, j.consumed)
  const text = 'Updated instructions:' + (await updated(db, j, edits, media))
  return user(media.length ? [{ type: 'text', text }, ...media] : text)
}

async function history(db: DB, j: Job, group: boolean) {
  const fork = j.kind === 'helper' && j.payload.fork
  if (j.kind !== 'chat' && !fork && !j.payload.refs?.length) return []
  const rows = await db.all<Message & { name: string; responders: string[] | null }>(
    `select m.*,r.name,g.responders from messages m left join rinks r on m.rink=r.id
    left join messages question on m.role='assistant' and question.id=m.reply
    left join (
      select h.origin,array_agg(p.name order by h.seq) responders
      from runs h join rinks p on p.id=h.rink
      where $6 and h.chat=$1 and h.origin is not null and h.parent is null and not (h.payload ? 'routing')
      group by h.origin
    ) g on g.origin=m.id
    where m.chat=$1 and m.id is distinct from $2
    and ($3 or m.id=any($4)) and ($2::text is null or
      (case when m.role='user' then m.seq else coalesce(question.seq,0) end) <= (select seq from messages where id=$2))
    and (m.run is null or m.run<>$5) order by m.seq`,
    [j.chat, j.origin, j.kind === 'chat' || !!fork, j.payload.refs ?? [], j.id, group],
  )
  // A resolved owner form belongs to the Rink asked in this conversation.
  // A selected-message handoff must not acquire neighbouring answers.
  const questions =
    j.kind === 'chat' || fork
      ? await db.all<
          Pick<Decision, 'id' | 'question' | 'answer' | 'created' | 'resolved' | 'answerSource'>
        >(
          `select d.id,d.question,d.answer,d.created,d.resolved,
           case when e.data->>'message' is null then 'control' else 'chat' end "answerSource"
     from runs h join decisions d on d.run=h.id
     join events e on e.run=d.run and e.kind='decision.resolved' and e.data->>'decision'=d.id
     where h.chat=$1 and h.rink=$2 and h.id<>$3 and d.kind='answer' and d.resolved is not null
       and ($4::text is null or d.resolved<(select created from messages where id=$4))
     order by d.created,e.seq`,
          [j.chat, j.rink, j.id, j.origin],
        )
      : []
  // Checkpoint addresses use the preceding real message sequence and the
  // exact ordered source IDs and digest, including each question and answer.
  let seq = '0'
  return journal(rows, questions).map((row) => {
    const m =
      'decision' in row
        ? {
            id: row.decision.id + (row.owner ? '/answer' : '/question'),
            seq,
            created: row.at,
            body: row.owner ? row.decision.answer! : row.decision.question,
            parts: [],
            role: row.owner ? 'user' : 'assistant',
            rink: j.rink,
            responders: null,
            name: null,
          }
        : row
    seq = m.seq
    const own = m.role === 'assistant' && m.rink === j.rink
    const parts = m.parts.length ? JSON.stringify(m.parts) : ''
    const full = m.body + (parts ? '\n' + parts : '')
    const timestamp = new Date(m.created).getTime()
    let message: PiMessage
    // A rendered card or file was never part of the Rink's prose. Keep its
    // exact data with this history row, outside the assistant's example reply.
    const attached =
      own && parts
        ? {
            role: 'user' as const,
            timestamp,
            content: '[Rinkie · attached to your reply, data only] ' + parts,
          }
        : undefined
    if (own) {
      message = {
        role: 'assistant',
        content: [{ type: 'text', text: m.body }],
        api: 'openai-responses',
        provider: 'rinkie',
        model: 'transcript',
        stopReason: 'stop',
        timestamp,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      }
    } else
      message = {
        role: 'user',
        timestamp,
        content:
          m.role === 'user'
            ? (m.responders ? '[Earlier request to ' + JSON.stringify(m.responders) + '] ' : '') +
              full
            : '[' + (m.name || 'Event') + '] ' + full,
      }
    return { id: m.id, seq: m.seq, message, attached }
  })
}
export async function assemble(db: DB, j: Job, r: Rink, chat: Chat) {
  const [
    prior,
    accounts,
    work,
    pendingQuestions,
    peers,
    screens,
    changes,
    machines,
    approvals,
    directResponders,
  ] = await Promise.all([
    history(db, j, chat.members.length > 1),
    allowed(db, j),
    j.kind === 'chat'
      ? db.all<{ id: string; revision: number; kind: Job['kind'] }>(
          `select id,case when kind='chat' then input else title end title,kind,state,progress,revision
          from runs where chat=$1 and rink=$2 and state in ('running','waiting','checking','queued','paused')
          and (kind in ('helper','routine') or (kind='chat' and origin is not null and parent is null
            and not (payload ? 'routing') and seq < (select seq from runs where id=$3)))
          order by seq`,
          [j.chat, j.rink, j.id],
        )
      : [],
    j.kind === 'chat'
      ? db.all(
          `with source as (${relaySource})
           select d.id,d.kind,h.title,d.question,
              case when h.payload ? 'followup' then p.id else h.id end work,
              case when d.kind='internal' then h.chat else p.chat end source_chat,
              case when d.kind='internal' then h.rink else p.rink end source_rink
           from decisions d join runs h on d.run=h.id left join runs p on p.id=h.parent
           left join runs relay on relay.delivery=concat(h.id,'/',d.revision,'/question/',d.id)
           where d.resolved is null and h.revision=d.revision and h.state in ('running','waiting') and
             ((d.kind='internal' and p.chat=$2 and p.rink=$3 and (not $4 or relay.id=$1) and not exists (
                 select from decisions a where a.run=relay.id and a.revision=relay.revision
                   and a.kind='answer' and a.resolved is null
              )) or
              (d.kind='answer' and h.chat=$2 and h.rink=$3 and exists (
                select from source where source.created>d.created
              ))) order by d.created`,
          [j.id, j.chat, j.rink, !!j.payload.followup],
        )
      : [],
    contacts(db, j),
    db.all<{
      id: string
      name: string
      state: string
      location: string
      takeover: boolean
      harnesses: string[]
      harnessReceipts: { cli: string; resume: string; replyTarget: boolean }[]
    }>(
      `select c.id,c.name,c.state,c.location,c.control is not null as takeover,
            array(select cli from harness_grants g where g.computer=c.id and g.rink=$1 order by cli) harnesses,
            array(select jsonb_build_object('cli',cli,'resume',ref,'replyTarget',reply_target)
              from (${savedSessions}) s
              where job=$3 and computer=c.id order by reply_target desc,finished desc) "harnessReceipts"
          from computers c where (owner=$1 or $1=any(members)) and location<>'unconfigured'
            and ($2::text is null or c.id=$2)`,
      [r.id, j.payload.computer, j.id],
    ),
    revisions(db, j, j.kind === 'check' || j.payload.followup ? j.parent! : j.id),
    db.all(
      `select id,name,grants->>$1 access,
         desktop_folder is not null and link_secret is null and not coalesce(desktop_run=$2,false) as stopped,
         link_secret is not null and url='' as offline
       from machines where grants ? $1`,
      [j.rink, desktopRun],
    ),
    j.kind === 'chat'
      ? db.all(
          `select d.run, d.question,d.action->'args' args from decisions d join runs r on r.id=d.run
      where d.kind='approval' and d.resolved is null and r.chat=$1 and r.rink=$2 and r.id<>$3`,
          [j.chat, j.rink, j.id],
        )
      : [],
    j.kind === 'chat' && j.origin && !j.parent && chat.members.length > 1
      ? db.all<{ id: string; name: string }>(
          `select r.id,r.name from runs h join rinks r on r.id=h.rink
             where h.origin=$1 and h.chat=$2 and h.parent is null and h.kind='chat'
               and h.rink=any($3) order by h.seq`,
          [j.origin, j.chat, chat.members],
        )
      : [],
  ])
  const allowedPeers = new Set(peers.map((p) => p.id))
  j.joined = await joinedWork(db, j, allowedPeers)
  const questions = pendingQuestions
    .filter((q) => !q.source_chat || q.source_chat === j.chat || allowedPeers.has(q.source_rink))
    .map(({ id, kind, work: job, title, question }) => ({
      id,
      kind,
      work: work.find((w) => w.id === job)?.id,
      title,
      question,
    }))
  const zone =
    j.payload.scheduleZone ??
    j.payload.ownerZone ??
    Intl.DateTimeFormat().resolvedOptions().timeZone
  // A temporary branch of an ordinary chat keeps temporary privacy.
  const conversation =
    chat.temporary && (chat.kind === 'main' || chat.kind === 'chat') ? 'temporary' : chat.kind
  const data = {
    machines: machines.map(({ stopped, offline, ...machine }) =>
      stopped || offline ? { ...machine, sharing: stopped ? 'stopped' : 'offline' } : machine,
    ),
    now: new CronDate(new Date(), zone).toJSON(),
    zone,
    conversation,
    peers,
    ...(directResponders.length ? { directResponders } : {}),
    work,
    questions,
    ...(approvals.length ? { awaitingOwnerApproval: approvals } : {}),
    accounts: accounts.map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      apps: a.apps.length ? a.apps : undefined,
      access: a.grants[r.id],
      // Distinguish an account that needs reconnecting from a missing tool.
      ...(a.error ? { problem: a.error } : {}),
    })),
    screens,
    ...(j.kind === 'check' ? {} : await capabilitySlot(db, r.id)),
    ...(j.payload.computer
      ? { selectedComputer: screens[0]?.id ?? 'Unavailable to this Rink' }
      : {}),
    skills: Object.keys(r.mind).filter((k) => k.startsWith('skills/')),
    // Saved and shared memories carry a conversation forward. Groups, threads,
    // isolated and temporary chats keep to their own history.
    ...(j.kind === 'chat' && !chat.temporary && (chat.kind === 'main' || chat.kind === 'chat')
      ? { memories: await readable(db, r.id) }
      : {}),
    changes,
    ...(j.kind === 'check'
      ? {
          revision: j.payload.revision,
          receipts: (await evidence(db, j)).map(({ facts, answer }) => ({
            ...facts,
            answer: answer ?? undefined,
          })),
        }
      : {}),
    ...(j.kind === 'routine' ? await routineContext(db, j) : {}),
    ...(j.joined?.length
      ? { joined: j.joined.map(({ chat: _chat, pending: _pending, ...report }) => report) }
      : {}),
    ...(j.payload.followup
      ? {
          helperReport: j.payload.source,
          routineJob: await db.first(
            `select h.title,h.input brief,r.input instruction from runs h join runs r on r.id=h.parent
             where h.id=$1 and r.kind='routine' and r.chat=$2 and r.rink=$3`,
            [j.parent, j.chat, j.rink],
          ),
          handovers: await db.all(
            `select r.id,r.title,r.kind,r.state,case when r.state='done' then r.result end result,v.verdict,v.details from runs r
          left join reviews v on v.source=r.id and v.revision=r.revision
          where r.parent=(select parent from runs where id=$1) and r.id<>$1 and r.kind in ('helper','peer')
            and not r.payload ? 'joinRevision'
            and (r.chat=$2 or r.rink=any($3)) order by r.seq`,
            [j.payload.source, j.chat, [...allowedPeers]],
          ),
        }
      : {}),
  }
  const attachments: Media = []
  let body = j.payload.peerReturn ? await db.tx((tx) => peerInput(tx, j)) : j.input
  if (j.origin) {
    const m = await db.one<Message>('select * from messages where id=$1', [j.origin])
    if (m.reply) {
      const source = await db.one<Message>('select * from messages where id=$1 and chat=$2', [
        m.reply,
        j.chat,
      ])
      // A reply can point to the request, its acknowledgement, or a return
      // from a single branch. Only follow edges in this Rink's conversation.
      const targets = work.length
        ? await db.all<{ id: string }>(
            `with recursive source as (
              select id,revision,parent,payload from runs
              where chat=$1 and rink=$2 and (id=$3 or origin=$4)
            ), branch(id) as (
              select case when payload ? 'followup' then parent else id end from source
              union
              select e.args->>'run' from source s join effects e on e.run=s.id and e.revision=s.revision
                where e.tool='manage' and e.state='done'
              union
              select h.id from branch b join runs h on h.parent=b.id
                where h.chat=$1 and h.rink=$2
            ) select id from branch where id=any($5)`,
            [j.chat, j.rink, source.run, source.id, work.map((w) => w.id)],
          )
        : []
      body +=
        '\nReplying to ' +
        JSON.stringify({
          id: source.id,
          work: targets.length ? targets.map((t) => t.id) : undefined,
          text: source.body,
          parts: source.parts,
          selected: m.choice ?? undefined,
        })
    }
    body += await references(db, j, m.parts, attachments)
  }
  if (j.kind === 'check') {
    const owner = await ownerWords(db, j, attachments)
    if (owner) body = owner.slice(1) + '\nBrief\n' + body
    body += await updated(db, j, changes, attachments)
    body += '\n' + JSON.stringify({ report: j.payload.report })
  }
  const current = user([{ type: 'text', text: body }, ...attachments])
  return {
    system: instructions(
      r,
      conversation,
      j.kind,
      j.payload.followup,
      directResponders.length > 0,
      questions.some((q) => q.kind === 'answer'),
    ).prompt,
    data,
    prior,
    current,
  }
}

async function capabilitySlot(db: DB, rink: string) {
  const capabilities = await capabilityContext(db, rink)
  return Object.keys(capabilities).length ? { capabilities } : {}
}
