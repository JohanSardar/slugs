// Opt-in desktop recording. Off unless the owner turns it on for a Computer.
// Each step records what happened and, where the desktop answers, a frame after it.
// A session is one Run, or one period of a person's control. Typed text is never
// recorded: the step reads "Typed text".
import { id, Problem, type DB, type Query } from '../db/index.ts'
import type { Operation } from './service.ts'

type Actor = { device: string; controlRevision?: string } | { run: string }
const actorOf = (by: Actor) =>
  'device' in by ? 'device:' + by.device + ':' + (by.controlRevision ?? '') : 'run:' + by.run

export function summary(action: Operation): string {
  switch (action.op) {
    case 'exec':
      return 'Ran ' + action.command
    case 'read':
      return 'Read ' + action.path
    case 'write':
      return 'Wrote ' + action.path
    case 'list':
      return 'Listed ' + (action.path || '.')
    case 'screen':
      return 'Viewed the screen'
    case 'click':
      return 'Clicked at ' + action.x + ', ' + action.y
    case 'move':
      return 'Moved the pointer to ' + action.x + ', ' + action.y
    case 'scroll':
      return 'Scrolled at ' + action.x + ', ' + action.y
    case 'type':
      return 'Typed text'
    case 'press':
      return 'Pressed ' + [...(action.modifiers ?? []), action.key].join('+')
  }
}

const prune = (db: Query, computer: string) =>
  db.all(
    `delete from recordings r using computers c where r.computer=c.id and c.id=$1
       and c.recording_days is not null and r.started < clock_timestamp() - make_interval(days => c.recording_days)`,
    [computer],
  )

/** Called after an operation succeeds. Recording must never break or delay the operation's outcome. */
export async function record(
  db: Query,
  computer: string,
  by: Actor,
  action: Operation,
  frame: () => Promise<Uint8Array | undefined>,
) {
  try {
    const c = await db.first('select recording from computers where id=$1', [computer])
    if (!c?.recording) return
    const actor = actorOf(by)
    const png = await frame().catch(() => undefined)
    await prune(db, computer)
    const r = await db.one(
      `insert into recordings(id,computer,actor) values($1,$2,$3)
       on conflict(computer,actor) where ended is null do update set actor=excluded.actor returning id`,
      [id(), computer, actor],
    )
    await db.all('insert into recording_steps(recording,op,summary,png) values($1,$2,$3,$4)', [
      r.id,
      action.op,
      summary(action),
      png ? Buffer.from(png) : null,
    ])
  } catch {
    // A full disk or a dropped table must not turn a completed action into a failure.
  }
}

export async function recordingSettings(
  db: DB,
  computer: string,
  settings: { enabled: boolean; days: number | null },
) {
  if (settings.days !== null && !(Number.isInteger(settings.days) && settings.days > 0))
    throw new Problem('Keep recordings for a whole number of days, or until deleted.')
  return db.tx(async (tx) => {
    const row = await tx.first(
      `update computers set recording=$2,recording_days=$3 where id=$1 returning recording,recording_days days`,
      [computer, settings.enabled, settings.days],
    )
    if (!row) throw new Problem('Computer not found.', 404)
    // Turning recording off ends the open sessions. What was recorded stays until deleted or expired.
    if (!settings.enabled)
      await tx.all(
        'update recordings set ended=clock_timestamp() where computer=$1 and ended is null',
        [computer],
      )
    await prune(tx, computer)
    tx.emit('computer.changed', {}, { computer })
    return row
  })
}

export async function recordings(db: DB, computer: string) {
  await prune(db, computer)
  return db.all(
    `select r.id,r.actor,r.started,r.ended,count(s.seq)::int steps from recordings r
     left join recording_steps s on s.recording=r.id where r.computer=$1
     group by r.id order by r.started desc`,
    [computer],
  )
}

/** Playback metadata in order. Frames are fetched one at a time. */
export async function playback(db: DB, computer: string, recording: string) {
  await prune(db, computer)
  const r = await db.first(
    'select id,actor,started,ended from recordings where id=$1 and computer=$2',
    [recording, computer],
  )
  if (!r) throw new Problem('Recording not found.', 404)
  const steps = await db.all(
    `select seq,at,op,summary,png is not null frame from recording_steps where recording=$1 order by seq`,
    [recording],
  )
  return { ...r, steps }
}

export async function frame(db: DB, computer: string, recording: string, seq: number) {
  const row = await db.first<{ png: Buffer | null }>(
    `select s.png from recording_steps s join recordings r on r.id=s.recording
     where r.id=$1 and r.computer=$2 and s.seq=$3`,
    [recording, computer, seq],
  )
  if (!row?.png) throw new Problem('No frame for this step.', 404)
  return row.png
}

export const deleteRecording = (db: DB, computer: string, recording: string) =>
  db.all('delete from recordings where id=$1 and computer=$2', [recording, computer])
