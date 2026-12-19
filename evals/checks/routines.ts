import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { InstanceState, Rule } from '../../packages/contracts/index.ts'
import { disposable, live } from '../instance.ts'

/**
 * Scheduled, event and heartbeat Routines on a disposable Instance with its own PostgreSQL. The
 * API saves, edits and pauses Routines as the Routines view does. The real scheduler (`tick` from
 * packages/routines) then runs against that database with a chosen clock, so occurrences across
 * the 2027 daylight saving changes in America/Chicago fire exactly as the worker would fire them.
 * No model is configured: runs are admitted and recorded, not executed. Real-model Routine runs
 * are in evals/interactive.ts.
 *
 *   node evals/checks/routines.ts
 */
const dir = await mkdtemp(join(tmpdir(), 'rinkie-routines-'))
const { client: api, database } = await disposable({
  log: join(dir, 'instance.log'),
  keep: false,
  startupMs: 240_000,
})
process.env.DATABASE_URL = database
const { database: open } = await import('../../packages/db/index.ts')
const { tick } = await import('../../packages/routines/index.ts')
const db = open()

const results: { name: string; pass: boolean; detail: string }[] = []
const check = (name: string, pass: boolean, detail: string) => {
  results.push({ name, pass, detail })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}: ${detail}`)
}
const occurrences = async (routine: string) =>
  (
    await db.all<{ occurrence: string }>(
      'select occurrence from occurrences where routine=$1 order by occurrence',
      [routine],
    )
  ).map((o) => o.occurrence)
const at = (iso: string) => new Date(iso)
// The worker ticks every second, and a tick skips a Routine whose chat another transaction holds.
// Advance the clock the same way: tick until nothing due at that instant is left.
async function advance(to: string) {
  let fired = 0
  for (;;) {
    fired += await tick(db, at(to))
    const due = await db.first('select 1 from routines where enabled and next_at <= $1', [at(to)])
    if (!due) return fired
  }
}

try {
  const zone = 'America/Chicago'
  const created = await api.send<{ rink: { id: string }; chat: string }>('POST', '/api/rinks', {
    model: 'none/none',
  })
  const rink = created.body.rink.id
  const chat = created.body.chat
  let state = await api.get<InstanceState>('/api/state')
  check(
    'a new Rink starts with no Routine (no default daily brief)',
    !state.routines.some((r) => r.rink === rink),
    `${state.routines.filter((r) => r.rink === rink).length} Routines`,
  )
  const save = async (rule: Partial<Rule> & { trigger: string; title: string }) => {
    const res = await api.send<Rule & { version: number }>('POST', '/api/routines', {
      rink,
      chat,
      zone,
      instruction: 'Post the weekly reminder.',
      enabled: true,
      ...rule,
    })
    if (res.status !== 200) throw Error(`Saving ${rule.title} failed: ${JSON.stringify(res.body)}`)
    return res.body
  }

  // 1. Weekly Monday 08:00 Chicago across the March change: 14:00Z in CST, then 13:00Z in CDT.
  const weekly = await save({
    title: 'Monday margins',
    trigger: '0 8 * * 1',
    starts_at: '2027-03-01',
  })
  state = await api.get<InstanceState>('/api/state')
  const shown = state.routines.find((r) => r.id === weekly.id)
  check(
    'saved Routine is visible with its next run',
    shown?.next_at !== undefined &&
      new Date(shown.next_at!).toISOString() === '2027-03-01T14:00:00.000Z',
    `next_at ${shown?.next_at}`,
  )
  const early = await advance('2027-03-01T13:59:59.999Z')
  const onTime = await advance('2027-03-01T14:00:00.000Z')
  check(
    'nothing fires a millisecond early; one run fires on time',
    early === 0 && onTime === 1,
    `${early} then ${onTime}`,
  )
  const repeat = await advance('2027-03-01T14:00:00.000Z')
  check('a repeated tick at the same instant adds no run', repeat === 0, `${repeat} more`)
  await advance('2027-03-22T13:00:00.000Z')
  check(
    'weekly 08:00 stays 08:00 local across spring forward',
    JSON.stringify(await occurrences(weekly.id)) ===
      JSON.stringify([
        '2027-03-01T14:00:00.000Z',
        '2027-03-08T14:00:00.000Z',
        '2027-03-15T13:00:00.000Z',
        '2027-03-22T13:00:00.000Z',
      ]),
    (await occurrences(weekly.id)).join(', '),
  )

  // 2. A skipped wall time (02:30 on 14 March) moves forward by the gap and runs once.
  const skipped = await save({
    title: 'Night check',
    trigger: '30 2 * * *',
    starts_at: '2027-03-13',
  })
  await advance('2027-03-15T12:00:00.000Z')
  check(
    '02:30 daily runs at 03:30 CDT on the spring-forward day, once',
    JSON.stringify(await occurrences(skipped.id)) ===
      JSON.stringify([
        '2027-03-13T08:30:00.000Z',
        '2027-03-14T08:30:00.000Z',
        '2027-03-15T07:30:00.000Z',
      ]),
    (await occurrences(skipped.id)).join(', '),
  )

  // 3. A repeated wall time (01:30 on 7 November) runs at its first copy only.
  const repeated = await save({
    title: 'Early check',
    trigger: '30 1 * * *',
    starts_at: '2027-11-06',
  })
  await advance('2027-11-08T12:00:00.000Z')
  check(
    '01:30 daily runs once on the fall-back day, at the first 01:30',
    JSON.stringify(await occurrences(repeated.id)) ===
      JSON.stringify([
        '2027-11-06T06:30:00.000Z',
        '2027-11-07T06:30:00.000Z',
        '2027-11-08T07:30:00.000Z',
      ]),
    (await occurrences(repeated.id)).join(', '),
  )

  // 4. A heartbeat: every 30 minutes in working hours on weekdays.
  const heartbeat = await save({
    title: 'Inbox heartbeat',
    trigger: '*/30 9-17 * * 1-5',
    starts_at: '2027-03-19',
    instruction: 'Check for anything urgent. Stay quiet if nothing needs me.',
  })
  await advance('2027-03-19T15:10:00.000Z')
  const beats = await occurrences(heartbeat.id)
  check(
    'heartbeat fires every 30 minutes from 09:00 local, never before',
    JSON.stringify(beats) ===
      JSON.stringify([
        '2027-03-19T14:00:00.000Z',
        '2027-03-19T14:30:00.000Z',
        '2027-03-19T15:00:00.000Z',
      ]),
    beats.join(', '),
  )
  const runs = await db.all<{ kind: string; lane: string; payload: { routine: string } }>(
    "select kind,lane,payload from runs where payload->>'routine'=$1",
    [heartbeat.id],
  )
  check(
    'each heartbeat is a Routine run in the Routine lane',
    runs.length === 3 &&
      runs.every((r) => r.kind === 'routine' && r.lane === 'routine/' + heartbeat.id),
    runs.map((r) => r.kind + ' ' + r.lane).join('; '),
  )

  // 5. Edit: a stale version is refused; the current version moves the schedule. Saving uses the
  // real clock, which is before the start date, so the next run is the first 09:00 on 19 March.
  const stale = await api.send('POST', '/api/routines', {
    ...heartbeat,
    version: heartbeat.version - 1,
  })
  const edited = await save({ ...heartbeat, trigger: '0 9 * * 1-5', version: heartbeat.version })
  check(
    'editing needs the current version and recomputes the next run',
    stale.status === 409 && new Date(edited.next_at!).toISOString() === '2027-03-19T14:00:00.000Z',
    `stale HTTP ${stale.status}; next_at ${edited.next_at}`,
  )

  // 6. Pause (cancel): no next run and nothing fires; resuming skips the paused backlog.
  const paused = await save({ ...edited, enabled: false, version: edited.version })
  const whilePaused = await advance('2027-03-26T15:00:00.000Z')
  const resumed = await save({ ...paused, enabled: true, version: paused.version })
  check(
    'a paused Routine has no next run and never fires',
    paused.next_at === null && whilePaused === 0,
    `next_at ${paused.next_at}; ${whilePaused} fired`,
  )
  check(
    'resuming restores the next scheduled run',
    new Date(resumed.next_at!).toISOString() === '2027-03-19T14:00:00.000Z',
    `next_at ${resumed.next_at}`,
  )
  await advance('2027-03-22T14:00:00.000Z')
  const after = await occurrences(heartbeat.id)
  check(
    'an occurrence that already ran never runs twice after an edit',
    JSON.stringify(after) === JSON.stringify([...beats, '2027-03-22T14:00:00.000Z']) &&
      (await db.all("select 1 from runs where payload->>'routine'=$1", [heartbeat.id])).length ===
        4,
    after.join(', '),
  )

  // 7. Events: one run per event ID, deduplicated on retry, none for a paused Routine.
  const event = await save({
    title: 'Paid invoice',
    trigger: 'event:invoice.paid',
    instruction: 'Thank the customer.',
  })
  const fire = (request: string) =>
    api.send<{ runs: string[] }>('POST', '/api/triggers', {
      name: 'invoice.paid',
      request,
      context: JSON.stringify({ invoice: request }),
    })
  const first = await fire('inv-1')
  const retry = await fire('inv-1')
  const second = await fire('inv-2')
  check(
    'an event starts one run, and a retried event ID starts no second run',
    first.body.runs.length === 1 &&
      JSON.stringify(retry.body.runs) === JSON.stringify(first.body.runs) &&
      second.body.runs.length === 1 &&
      second.body.runs[0] !== first.body.runs[0],
    `inv-1 ${first.body.runs}; retry ${retry.body.runs}; inv-2 ${second.body.runs}`,
  )
  const eventRun = await db.first<{ payload: { context: string; occurrence: string } }>(
    'select payload from runs where id=$1',
    [first.body.runs[0]],
  )
  check(
    'the event run carries the event data',
    eventRun?.payload.context === JSON.stringify({ invoice: 'inv-1' }),
    String(eventRun?.payload.context),
  )
  await save({ ...event, enabled: false, version: event.version })
  const off = await fire('inv-3')
  check(
    'a paused event Routine starts nothing',
    off.body.runs.length === 0,
    `${off.body.runs.length} runs`,
  )
} finally {
  await db.close()
  await Promise.all([...live].map((close) => close()))
  await rm(dir, { recursive: true, force: true })
}
const failed = results.filter((r) => !r.pass)
console.log(`${results.length - failed.length}/${results.length} pass`)
process.exitCode = failed.length ? 1 : 0
