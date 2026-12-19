import { z } from 'zod'
import { effectOutcome } from './effects.ts'
import { desktopRun as launch, id, Problem, type DB, type Tx } from './index.ts'
import { listFiles } from '../library/index.ts'
import { copyMessages } from './branch.ts'
import { unseal } from '../access/index.ts'
import type { Rink, Chat, InstanceState, Message } from '../contracts/index.ts'

const text = z.string().trim().min(1)
const settings = z.object({
  name: text,
  group_description: z.string(),
  mark: z.number().int().nonnegative(),
  model: text,
  effort: text.nullable(),
  helper_model: text.nullable(),
  check_model: text.nullable(),
  fallbacks: z.array(text),
  auto_models: z.array(text),
  mode: z.enum(['ask', 'auto', 'full']),
  mind: z.record(text, z.string()),
  shares: z.array(text),
  contacts: z.array(text),
})
export const profile = settings.partial().strict()
export const newChat = z.object({
  title: text.optional(),
  members: z.array(text).min(1),
  kind: z.enum(['chat', 'temporary', 'isolated', 'thread', 'group']),
  origin: text.optional(),
  branch: z.boolean().optional(),
})
// Selecting a Computer narrows an existing grant. In a Group, each responder
// still needs its own access when it actually works.
export async function requireComputer(tx: Tx, computer: string, rinks: string[]) {
  if (
    !(await tx.first(
      `select 1 from computers where id=$1 and location<>'unconfigured'
       and (owner=any($2) or members && $2::text[]) for share`,
      [computer, rinks],
    ))
  )
    throw new Problem(
      'The selected Computer is unavailable to these recipients. Choose another Computer or clear the selection.',
      403,
    )
}

export async function createChat(tx: Tx, input: z.output<typeof newChat>, before = false) {
  const key = id(),
    members = [...new Set(input.members)]
  const available = await tx.all('select id from rinks where id=any($1)', [members])
  if (available.length !== members.length) throw new Problem('Unknown Rink')
  if (members.length > 1 && !['thread', 'group'].includes(input.kind))
    throw new Problem('Multiple Rinks need a Group')
  const origin = input.origin
    ? await tx.one<Message>('select * from messages where id=$1', [input.origin])
    : undefined
  const source = origin && (await tx.one<Chat>('select * from chats where id=$1', [origin.chat]))
  const branch = !!origin && (input.kind !== 'thread' || before || !!input.branch)
  // A copy keeps its conversation's audience and kind, so private or temporary history stays so.
  if (source) {
    if (
      members.length !== source.members.length ||
      members.some((r) => !source.members.includes(r))
    )
      throw new Problem('A branch or thread keeps the Rinks of its conversation')
    if (branch && input.kind !== (source.kind === 'main' ? 'chat' : source.kind))
      throw new Problem('A branch keeps the kind of its conversation')
  }
  const row = await tx.one<Chat>(
    'insert into chats(id,title,members,kind,origin,branch,temporary,automatic_title) values($1,$2,$3,$4,$5,$6,$7,$8) returning *',
    [
      key,
      input.title ?? (input.kind === 'group' ? 'New group' : 'New conversation'),
      members,
      input.kind,
      input.origin,
      branch,
      input.kind === 'temporary' || !!source?.temporary,
      input.title === undefined,
    ],
  )
  if (origin && source) {
    if (!branch) {
      // A thread carries the selected message and the replies it produced, nothing earlier.
      const rows = await tx.all<Message>(
        "select * from messages where chat=$1 and (id=$2 or (reply=$2 and role<>'user')) order by seq",
        [source.id, origin.id],
      )
      await copyMessages(tx, source, row, rows, 'event', origin.id)
    } else {
      const rows = await tx.all<Message>(
        'select * from messages where chat=$1 and (seq<$2 or ($3 and seq=$2)) order by seq',
        [source.id, origin.seq, !before],
      )
      await copyMessages(tx, source, row, rows)
    }
  }
  tx.emit('chat.created', { chat: key })
  return row
}
export async function saveProfile(
  tx: Tx,
  actor: string,
  input: z.output<typeof profile>,
  key?: string,
) {
  const before = key
    ? await tx.one<Rink>('select * from rinks where id=$1 for update', [key])
    : undefined
  const rink = key ?? id()
  const v = settings.parse({
    name: 'Atlas',
    group_description: '',
    mark: 0,
    mode: 'auto',
    mind: {},
    effort: null,
    helper_model: null,
    check_model: null,
    fallbacks: [],
    auto_models: [],
    shares: [],
    contacts: [],
    ...before,
    ...input,
  })
  if (
    v.shares.length &&
    (await tx.all('select id from rinks where id=any($1)', [v.shares])).length !==
      new Set(v.shares).size
  )
    throw new Problem('Unknown Rink for shared memory')
  if (
    v.contacts.length &&
    (v.contacts.includes(rink) ||
      (await tx.all('select id from rinks where id=any($1)', [v.contacts])).length !==
        new Set(v.contacts).size)
  )
    throw new Problem('Choose an existing peer Rink')
  const row = await tx.one<Rink>(
    before
      ? `update rinks set name=$2,mark=$3,model=$4,effort=$5,helper_model=$6,check_model=$7,
  fallbacks=$8,mode=$9,mind=$10,shares=$11,contacts=$12,group_description=$13,auto_models=$14,revision=revision+1 where id=$1 returning *`
      : `insert into rinks(id,name,mark,model,effort,helper_model,check_model,fallbacks,mode,mind,shares,contacts,group_description,auto_models) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning *`,
    [
      rink,
      v.name,
      v.mark,
      v.model,
      v.effort,
      v.helper_model,
      v.check_model,
      v.fallbacks,
      v.mode,
      v.mind,
      v.shares,
      v.contacts,
      v.group_description,
      v.auto_models,
    ],
  )
  await tx.all('insert into config_history(id,rink,revision,actor,data) values($1,$2,$3,$4,$5)', [
    id(),
    rink,
    row.revision,
    actor,
    v,
  ])
  if (!before) {
    await tx.all("insert into chats(id,title,members,kind) values($1,$2,$3,'main')", [
      id(),
      v.name,
      [rink],
    ])
    await tx.all("insert into computers(id,name,location,owner) values($1,$2,'unconfigured',$3)", [
      id(),
      v.name + '’s Computer',
      rink,
    ])
  } else if (v.name !== before.name) {
    await tx.all("update chats set title=$1 where kind='main' and $2=any(members)", [v.name, rink])
  }
  tx.emit('rink.saved', {}, { rink, revision: row.revision })
  return {
    rink: row,
    chat: (await tx.one("select id from chats where kind='main' and $1=any(members)", [rink]))
      .id as string,
  }
}
// Streamed text and snapshots must agree on the slot from the first paint.
export const streamColumns = `case when r.kind='chat' and r.parent is null and r.chat in
   (select id from chats where kind='group' or cardinality(members)>1)
  then (select e.seq from events e where e.run=r.id
    and ((e.kind='model.firstText' and coalesce(e.data->>'revision','1')=r.revision::text)
      or (e.kind='message.created' and exists
        (select from messages m where m.id=e.data->>'message' and m.role='assistant' and m.run=r.id)))
    order by e.seq limit 1)
end "firstOutput",
case when r.state='running' then
  (select e.seq from events e where e.run=r.id
   and (e.kind in ('run.started','run.recovered')
     or (e.kind='model.started' and e.data->>'phase' is distinct from 'compaction'))
   order by e.seq desc limit 1)
end "streamStart"`

async function machines(tx: Tx, device: string) {
  const rows = await tx.all<
    InstanceState['machines'][number] & {
      selection: string | null
      active: boolean
      remote: boolean
      online: boolean
    }
  >(
    `select id,name,grants,version,case when desktop_folder is null then url else '' end url,
       desktop_folder selection,coalesce(desktop_run=$1,false) or link_secret is not null active,
       link_device is not null remote,link_secret is not null and url<>'' online
     from machines order by name`,
    [launch],
  )
  return rows.map(({ selection, active, remote, online, ...machine }) => {
    if (!selection) return machine
    // The full local path belongs only on the Mac that picked it. Never send
    // the sealed record, the bridge token or the loopback address to a client.
    let path: string | undefined
    let mine = false
    if (launch || remote) {
      try {
        const saved = JSON.parse(unseal(selection, machine.id + ':folder'))
        mine = saved.device === device
        if (mine) path = saved.path
      } catch {
        // A restore without its key must still allow reviewing and removing the link.
      }
    }
    return { ...machine, folder: remote ? { active, path, online, mine } : { active, path } }
  })
}

function connectionLabel(id: string, value?: string | null) {
  if (!value) return
  try {
    return unseal(value, id + ':label')
  } catch {
    // The local account name still works when restoring without the encryption key.
    return undefined
  }
}

export function snapshot(db: DB, device: string) {
  return db.tx(async (tx) => {
    await tx.all('set transaction isolation level repeatable read read only')
    const rows = <T extends keyof InstanceState>(sql: string) =>
      tx.all(sql) as Promise<InstanceState[T]>
    return {
      cursor: (await tx.one('select coalesce(max(seq),0) seq from events')).seq as string,
      device,
      rinks: await rows<'rinks'>('select * from rinks order by created'),
      chats: await rows<'chats'>('select * from chats order by created'),
      messages: await rows<'messages'>(`select m.*, v.revision correction from messages m
          left join revisions v on v.message=m.id and v.run=m.run order by m.seq`),
      runs: await rows<'runs'>(
        `select id,chat,rink,parent,root,origin,kind,title,state,revision,consumed,progress,partial,error,result,created,updated,model,effort,
           ${streamColumns},
           (select instruction from revisions v where v.run=r.id and v.revision=r.revision) correction,
           r.payload ? 'routing' routing, r.payload->>'computer' computer,
           r.payload->>'routine' routine, r.payload->>'occurrence' occurrence,
           ((r.kind='routine' or r.payload ? 'followup') and r.state='done' and
            exists(select from effects e where e.run=r.id and e.revision=r.revision and e.tool='stay_quiet' and e.state='done')
            and not exists(select from deliveries d where d.run=r.id and d.revision=r.revision)) quiet,
           (select verdict from reviews where source=r.id and revision=r.revision) verdict,
           case when state in ('running','waiting','paused') then
             (select coalesce(jsonb_agg(receipt->'details'->'part' order by started),'[]'::jsonb) from effects e
               where e.run=r.id and e.revision=r.revision and e.receipt->'details'->'part' is not null)
           else '[]'::jsonb end "pendingParts",
           case when state='running' then
             (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('tool',tool,'op',coalesce(args->>'tool',args#>>'{request,op}',args->>'cli'),'account',coalesce(args->>'account',args->>'id'))) order by started),'[]'::jsonb)
              from effects e where e.run=r.id and e.revision=r.revision and e.state in ('started','sending'))
           else '[]'::jsonb end operations,
           case when kind='chat' then (
             select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
               'tool', e.tool, 'where', e.args->>'where', 'file', e.args->>'file',
               'op',coalesce(e.args->>'tool',e.args#>>'{request,op}',e.args->>'cli'),
               'account',coalesce(e.args->>'account',e.args->>'id'),
               'state', ${effectOutcome}
             )) order by e.started)
             from effects e left join decisions d using(run,revision,call)
             where e.run=r.id and e.revision=r.revision and e.tool in ('find','read_file','use','computer','harness')
           ) end lookups
           from runs r order by seq`,
      ),
      decisions: await rows<'decisions'>(
        `select d.id,d.run,d.revision,d.call,d.kind,d.question,d.created,d.resolved,d.answer,
           case when d.kind='answer' and d.resolved is not null then (
             select case when d.action->>'target'='setup' and d.action ? 'selected' then 'setup'
               when ev.data->>'message' is null then 'control' else 'chat' end
             from events ev where ev.run=d.run and ev.kind='decision.resolved' and ev.data->>'decision'=d.id
           ) end "answerSource",
           case when d.kind='approval' then ${effectOutcome} end outcome,
           d.action - 'grant' - 'observation' #- '{harness,grant}' as action,
           case when d.kind='approval' and d.answer='approve' and e.receipt->>'isError'='true'
           then e.receipt#>>'{details,value,error}' end "outcomeError"
         from decisions d left join effects e using(run,revision,call) join runs r on r.id=d.run
         where d.kind!='internal' order by d.created`,
      ),
      memories: await rows<'memories'>('select * from memories order by created desc'),
      routines: await rows<'routines'>('select * from routines order by created'),
      files: await listFiles(tx),
      notices: await rows<'notices'>('select * from notices order by created desc'),
      connections: (
        await rows<'connections'>(
          `select id,kind,name,url,services,provider_label "providerLabel",personal_access "personalAccess",capabilities,error,version,
          coalesce((select jsonb_object_agg(r.id,c.personal_access) from owner_personal_rinks r
            where inherits_connection(c,r.id)),'{}') || grants as grants,
          ask_first "askFirst",approval_revision "approvalRevision" from connections c order by name`,
        )
      ).map((row) => ({
        ...row,
        providerLabel: connectionLabel(row.id, row.providerLabel),
      })),
      computers: await rows<'computers'>(
        `select c.id,c.name,c.location,c.owner,c.members,c.mode,c.state,c.control,c.control_revision "controlRevision",c.updated,c.settings_version "settingsVersion",c.idle_seconds "idleSeconds",
          coalesce((select jsonb_agg(jsonb_build_object('rink',g.rink,'cli',g.cli) order by g.rink,g.cli)
            from harness_grants g where g.computer=c.id),'[]'::jsonb) harnesses
         from computers c order by c.name`,
      ),
      machines: await machines(tx, device),
      devices: await rows<'devices'>(
        'select id,name,created,account is not null account from devices where revoked is null order by created',
      ),
    } satisfies InstanceState
  })
}
