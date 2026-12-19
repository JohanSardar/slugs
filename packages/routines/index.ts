import { CronDate } from 'cron-parser'
import { id as newId, Problem, type DB, type Tx } from '../db/index.ts'
import { requireComputer } from '../db/workspace.ts'
import type { Rule as SavedRule } from '../contracts/index.ts'
import { boundary, inside, type Dates } from './dates.ts'
import { nextCron } from './cron.ts'
export { nextCron } from './cron.ts'

export type Rule = Omit<SavedRule, 'id' | 'next_at' | 'last_at'> & { id?: string }
type Schedule = Omit<Rule, keyof Dates> & Dates & { id: string }
type Routine = Schedule & { next_at: Date | null; spent_at: Date | null; version: number }

// A Rink copied before 021 has no ledger. An enabled one-shot with no
// remaining instant was already admitted. Recover it before pausing the copy.
export function spentOneOff(
  rule: Pick<Rule, 'enabled' | 'trigger' | 'zone'> & {
    next_at: string | Date | null
  },
) {
  return rule.enabled && !rule.next_at && rule.trigger.startsWith('once:')
    ? new CronDate(rule.trigger.slice(5), rule.zone).toDate()
    : null
}

function firstTime(rule: Schedule, now: Date) {
  const { trigger, zone } = rule
  if (trigger.startsWith('event:')) {
    if (!trigger.slice(6).trim()) throw new Problem('Missing event name')
    return null
  }
  if (trigger.startsWith('once:')) {
    const date = trigger.slice(5)
    if (
      /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/i.test(
        date,
      )
    ) {
      try {
        return new CronDate(date, zone).toDate()
      } catch {
        // Invalid calendar date.
      }
    }
    throw new Problem('Expected once: followed by an ISO datetime')
  }
  // cron-parser silently fills missing fields in abbreviated expressions.
  if (!trigger.startsWith('@') && trigger.split(/\s+/).length < 5)
    throw new Problem('Expected cron, once:datetime or event:name')
  try {
    return nextCron(rule, now)
  } catch {
    throw new Problem('Invalid cron schedule')
  }
}

function checkVersion(row: Routine, version?: number) {
  if (version !== undefined && row.version !== version)
    throw new Problem(
      'This routine changed. Reopen it or find the latest version before trying again.',
      409,
    )
}

export async function saveRule(tx: Tx, rule: Rule, now = new Date()) {
  const id = rule.id ?? newId()
  const trigger = rule.trigger.trim()
  try {
    new Intl.DateTimeFormat('en', { timeZone: rule.zone })
  } catch {
    throw new Problem('Invalid routine time zone')
  }
  const old =
    rule.id === undefined
      ? undefined
      : await tx.one<Routine>('select * from routines where id=$1 for update', [id])
  if (old) checkVersion(old, rule.version)
  if (
    !(await tx.first('select 1 from chats where id=$1 and $2=any(members) for share', [
      rule.chat,
      rule.rink,
    ]))
  )
    throw new Problem('Routine chat must include this Rink')

  const computer = rule.computer === undefined ? old?.computer : rule.computer
  if (computer && (old?.computer !== computer || old.rink !== rule.rink))
    await requireComputer(tx, computer, [rule.rink])

  const once = trigger.startsWith('once:')
  if (once && (rule.starts_at != null || rule.ends_at != null))
    throw new Problem('Use a start or end only with a recurring or event routine.')
  const starts_at = once
    ? null
    : rule.starts_at === undefined
      ? (old?.starts_at ?? null)
      : boundary(rule.starts_at, rule.zone, 'start')
  const ends_at = once
    ? null
    : rule.ends_at === undefined
      ? (old?.ends_at ?? null)
      : boundary(rule.ends_at, rule.zone, 'end')
  if (starts_at && ends_at && starts_at >= ends_at)
    throw new Problem('The end must be after the start.')

  const schedule = { ...rule, id, trigger, starts_at, ends_at }
  const same = old?.enabled && old.trigger === trigger && old.zone === rule.zone
  // Keep overdue work on an otherwise unchanged cadence. Moving the start
  // forward walks straight to the first retained slot, even during catch-up.
  const due =
    same && old.next_at && old.next_at <= now && (!old.ends_at || now < old.ends_at)
      ? old.next_at
      : null
  const cursor = due ? new Date(+due - 1) : starts_at?.getTime() === +now ? new Date(+now - 1) : now
  let next = firstTime(schedule, cursor)
  let spent = old ? (old.spent_at ?? spentOneOff(old)) : null
  if (
    old &&
    once &&
    next &&
    (spent?.getTime() === +next || (await admitted(tx, id, next.toISOString())))
  ) {
    spent = next
    next = null
  } else if (!rule.enabled || (ends_at && ends_at <= now)) next = null
  else if (
    same &&
    old.starts_at?.getTime() === starts_at?.getTime() &&
    old.ends_at?.getTime() === ends_at?.getTime()
  )
    next = old.next_at

  const row = await tx.one<Routine>(
    old
      ? `update routines set rink=$2,chat=$3,title=$4,instruction=$5,trigger=$6,zone=$7,enabled=$8,next_at=$9,computer=$10,model=$11,effort=$12,
           starts_at=$13,ends_at=$14,spent_at=$15,version=version+1
           where id=$1 returning *`
      : `insert into routines(id,rink,chat,title,instruction,trigger,zone,enabled,next_at,computer,model,effort,starts_at,ends_at,spent_at)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning *`,
    [
      id,
      rule.rink,
      rule.chat,
      rule.title,
      rule.instruction,
      trigger,
      rule.zone,
      rule.enabled,
      next,
      computer,
      rule.model === undefined ? old?.model : rule.model,
      rule.effort === undefined ? old?.effort : rule.effort,
      starts_at,
      ends_at,
      spent,
    ],
  )
  tx.emit(
    'routine.saved',
    { chat: row.chat },
    {
      routine: id,
      version: row.version,
      starts_at,
      ends_at,
      zone: row.zone,
      enabled: row.enabled,
    },
  )
  return row
}

function admitted(tx: Tx, id: string, occurrence: string) {
  return tx.first<{ run: string }>(
    'select run from occurrences where routine=$1 and occurrence=$2',
    [id, occurrence],
  )
}

type RoutineRun = {
  rink: string
  chat: string
  payload: {
    routine?: string
    occurrence?: string
    context?: string
    scheduleZone?: string
    routineTrigger?: string
    triggeredAt?: string
    starts_at?: string
    ends_at?: string
  }
}

// Read at execution time. A backlog may already be queued before the first check finishes.
export async function routineContext(db: DB, { rink, chat, payload }: RoutineRun) {
  const { routine, occurrence, context: eventData, scheduleZone, routineTrigger } = payload
  if (!routine) return {}
  // Moving a schedule must not carry the old conversation's results to a new audience.
  const scope = [routine, rink, chat]
  const completed = `r.kind='routine' and r.state='done' and r.payload->>'routine'=$1
    and r.rink=$2 and r.chat=$3`
  const previousCheck = await db.first(
    `select r.payload->>'occurrence' occurrence,r.updated "completedAt",r.result,
       exists(select from effects e where e.run=r.id and e.revision=r.revision
         and e.tool='stay_quiet' and e.state='done')
       and not exists(select from deliveries d where d.run=r.id and d.revision=r.revision) quiet
     from runs r where ${completed} order by r.updated desc,r.seq desc limit 1`,
    scope,
  )
  // A check can leave the last note intact. Its receipt already belongs to the run and revision.
  const savedNote = await db.first(
    `select r.payload->>'occurrence' occurrence,r.updated "completedAt",e.args->>'note' note
     from runs r join effects e on e.run=r.id and e.revision=r.revision
     where ${completed} and e.tool='save_routine_note' and e.state='done'
     order by r.updated desc,r.seq desc,e.finished desc,e.call desc limit 1`,
    scope,
  )
  // Supply the offset at each instant. A watch can cross a clock change.
  const local = (at?: string) => (at && scheduleZone ? new CronDate(at, scheduleZone).toJSON() : at)
  return {
    occurrence,
    scheduled:
      occurrence?.startsWith('manual:') || occurrence?.startsWith('event:') ? null : occurrence,
    scheduleZone,
    routineTrigger,
    triggeredAt: local(payload.triggeredAt),
    starts_at: local(payload.starts_at),
    ends_at: local(payload.ends_at),
    eventData,
    previousCheck,
    savedNote,
  }
}

// Every admission holds the routine lock through commit. Check the ledger after
// acquiring it so even simultaneous retries see the original run.
async function enqueue(tx: Tx, rule: Routine, occurrence: string, now: Date, context?: string) {
  const prior = await admitted(tx, rule.id, occurrence)
  if (prior) return prior.run
  const id = newId()
  const payload = {
    routine: rule.id,
    computer: rule.computer ?? undefined,
    occurrence,
    context,
    scheduleZone: rule.zone,
    routineTrigger: rule.trigger,
    triggeredAt: now,
    starts_at: rule.starts_at ?? undefined,
    ends_at: rule.ends_at ?? undefined,
  }
  // One execution lane for the schedule's shared state. Each occurrence still owns its run.
  await tx.all(
    `insert into runs(id,root,lane,rink,chat,kind,title,input,payload,model,effort)
     values($1,$1,$2,$3,$4,'routine',$5,$6,$7,$8,$9)`,
    [
      id,
      'routine/' + rule.id,
      rule.rink,
      rule.chat,
      rule.title,
      rule.instruction,
      payload,
      rule.model,
      rule.effort,
    ],
  )
  await tx.all('insert into occurrences(routine,occurrence,run) values($1,$2,$3)', [
    rule.id,
    occurrence,
    id,
  ])
  await tx.all('update routines set last_at=$2 where id=$1', [rule.id, now])
  const target = { id, chat: rule.chat }
  tx.emit('run.queued', target, { kind: 'routine' })
  tx.emit('routine.fired', target, {
    routine: rule.id,
    occurrence,
    starts_at: rule.starts_at,
    ends_at: rule.ends_at,
    zone: rule.zone,
  })
  return id
}

const eligible = `select r.* from routines r join chats c on c.id=r.chat and r.rink=any(c.members)
                  where r.enabled`
const lock = 'for update of r for share of c'

export async function fire(
  tx: Tx,
  id: string,
  occurrence: string,
  now = new Date(),
  context?: string,
  version?: number,
) {
  if (!occurrence.trim()) throw new Problem('Missing routine occurrence')
  const row = await tx.first<Routine>(`${eligible} and r.id=$1 ${lock}`, [id])
  if (!row) return null
  if (version !== undefined && version !== row.version) {
    const prior = await admitted(tx, id, occurrence)
    if (prior) return prior.run
    checkVersion(row, version)
  }
  if (!occurrence.startsWith('manual:') && !inside(row, now)) return null
  return enqueue(tx, row, occurrence, now, context)
}

export async function signalEvent(
  tx: Tx,
  name: string,
  eventId: string,
  context: string,
  now = new Date(),
) {
  if (!name.trim() || !eventId.trim()) throw new Problem('Missing event name or ID')
  const rows = await tx.all<Routine>(`${eligible} and r.trigger=$1 order by r.id ${lock}`, [
    'event:' + name,
  ])
  const occurrence = 'event:' + JSON.stringify([name, eventId])
  const runs: string[] = []
  for (const row of rows)
    if (inside(row, now)) runs.push(await enqueue(tx, row, occurrence, now, context))
  return runs
}

// Check only at the first automatic model dispatch. A recovered model exchange
// and an owner's explicit resume, retry or correction are already in progress.
export async function staleRoutine(tx: Tx, job: RoutineRun & { id: string; created: string }) {
  const { routine, occurrence, routineTrigger, triggeredAt, scheduleZone } = job.payload
  if (
    !routine ||
    !occurrence ||
    occurrence.startsWith('manual:') ||
    routineTrigger?.startsWith('once:')
  )
    return
  if (
    await tx.first(
      `select 1 from events where run=$1 and (kind in ('run.paused','run.steered','run.failed')
       or (kind='model.started' and data->>'phase' is distinct from 'compaction'))`,
      [job.id],
    )
  )
    return
  const rule = await tx.first<Routine>(
    'select * from routines where id=$1 and rink=$2 and chat=$3 for share',
    [routine, job.rink, job.chat],
  )
  if (!rule) return 'The routine moved before this check started.'
  if (!rule.enabled) return 'The routine was paused before this check started.'
  const event = occurrence.startsWith('event:')
  const due = new Date(event ? (triggeredAt ?? job.created) : occurrence)
  if (!inside(rule, due) || !inside(rule, new Date()))
    return 'Outside the routine’s scheduled dates.'
  if (routineTrigger && (rule.trigger !== routineTrigger || rule.zone !== scheduleZone)) {
    if (
      event
        ? rule.trigger !== routineTrigger
        : rule.trigger.startsWith('once:') ||
          rule.trigger.startsWith('event:') ||
          nextCron(rule, new Date(+due - 1))?.getTime() !== +due
    )
      return 'The trigger changed before this check started.'
  }
}

export async function tick(db: DB, now?: Date) {
  // Commit each due instant independently. A restart resumes at the first
  // uncommitted instant, even when multiple workers drain a backlog.
  const through = now ?? new Date()
  let count = 0
  for (;;) {
    const fired = await db.tx(async (tx) => {
      const row = await tx.first<Routine & { next_at: Date }>(
        `${eligible} and r.next_at <= $1 order by r.next_at,r.id limit 1
       for update of r skip locked for share of c skip locked`,
        [through],
      )
      if (!row) return null
      const at = now ?? new Date()
      if (row.ends_at && at >= row.ends_at) {
        await tx.all('update routines set next_at=null where id=$1', [row.id])
        tx.emit(
          'routine.ended',
          { chat: row.chat },
          { routine: row.id, ends_at: row.ends_at, firstMissed: row.next_at },
        )
        return false
      }
      const once = row.trigger.startsWith('once:')
      let next: Date | null = null
      try {
        if (!once) next = nextCron(row, row.next_at)
      } catch {
        // A stored trigger this version cannot read, such as one from an edited
        // Rink copy, runs its due instant and stops. It must not hold up other Routines.
        tx.emit(
          'routine.ended',
          { chat: row.chat },
          { routine: row.id, error: 'Rinkie cannot read this schedule. Edit its trigger.' },
        )
      }
      const valid = inside(row, row.next_at)
      if (valid) await enqueue(tx, row, row.next_at.toISOString(), at)
      await tx.all(
        'update routines set next_at=$2,spent_at=case when $3 then next_at else spent_at end where id=$1',
        [row.id, next, once],
      )
      return valid
    })
    if (fired === null) return count
    if (fired) count++
  }
}
