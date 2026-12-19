import { CronExpressionParser } from 'cron-parser'
import type { Rule } from '../../packages/contracts/index.ts'
import type { CaseTrace, Fact, RunTrace, StepTrace } from '../facts.ts'

/**
 * Record builders shared by the case facts in this folder. Each one reads tool calls as
 * GET /api/runs/:id stored them, and the memories, Routines and files the client saw after a
 * step. None reads reply text. A call waiting on an approval the owner has not answered counts
 * as a proposal, never as a change: the runner leaves every approval open.
 */
export type Call = {
  run: string
  revision?: number
  call?: string
  tool: string
  args: Record<string, unknown>
  state: string
  outcome?: string | null
  output?: string | null
}
type Name = string | RegExp
export type Slot = { minute: number; hour: number; days: number[]; zone: string }

const list = (items: string[], empty = 'none') => (items.length ? items.join('; ') : empty)
const step = (t: CaseTrace, i: number) => {
  const s = t.steps[i]
  if (!s) throw Error(`The case has no step ${i}`)
  return s
}
const named = (name: string, want?: Name) =>
  want === undefined || (typeof want === 'string' ? name === want : want.test(name))
const short = (text: string) => (text.length > 60 ? text.slice(0, 57) + '...' : text)

export function calls(s: StepTrace, tool: string): Call[] {
  return s.runs
    .flatMap((r) =>
      'effects' in r.detail && Array.isArray(r.detail.effects) ? (r.detail.effects as Call[]) : [],
    )
    .filter((e) => e.tool === tool)
}
const applied = (e: Call) => (e.outcome ?? e.state) === 'done'
function awaitingOwner(s: StepTrace, e: Call) {
  return (
    (e.outcome ?? e.state) === 'waiting' &&
    s.decisions.some(
      (d) =>
        d.kind === 'approval' &&
        !d.resolved &&
        d.run === e.run &&
        d.revision === e.revision &&
        ((d as { call?: string }).call ?? e.call) === e.call,
    )
  )
}

// Library writes that completed, with the file ID and version the save returned.
function saved(s: StepTrace) {
  return calls(s, 'save_file')
    .filter(applied)
    .flatMap((e) => {
      const ref = parse(e.output)
      return typeof ref?.file === 'string' && typeof ref.version === 'number'
        ? [
            {
              name: String(e.args.name),
              file: ref.file,
              version: ref.version,
              content: String(e.args.content ?? ''),
            },
          ]
        : []
    })
}
function parse(text?: string | null): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text ?? '')
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
const label = (want?: Name) =>
  want === undefined
    ? 'a Library file'
    : typeof want === 'string'
      ? want
      : `a file matching ${want}`

export const fileSaved = (i: number, want: { name?: Name; created?: boolean } = {}): Fact => ({
  name: `${want.created ? 'a new file' : label(want.name)} is saved in step ${i}`,
  check: (t) => {
    const rows = saved(step(t, i))
    const hits = rows.filter((f) => named(f.name, want.name) && (!want.created || f.version === 1))
    return {
      pass: hits.length > 0,
      detail: list(
        rows.map((f) => `${f.name} v${f.version}`),
        'no completed save_file',
      ),
    }
  },
})

// The same file, by ID, gets a later version. A new file with the same name does not count.
export const fileRevised = (i: number, from: number, want?: Name): Fact => ({
  name: `${label(want)} from step ${from} gets a new version in step ${i}`,
  check: (t) => {
    const ids = new Set(
      saved(step(t, from))
        .filter((f) => named(f.name, want))
        .map((f) => f.file),
    )
    const rows = saved(step(t, i))
    return {
      pass: rows.some((f) => ids.has(f.file) && f.version > 1),
      detail: !ids.size
        ? `no ${label(want)} was saved in step ${from}`
        : list(
            rows.map((f) => `${f.name} v${f.version}${ids.has(f.file) ? '' : ' (another file)'}`),
            'no completed save_file',
          ),
    }
  },
})

export const fileUntouched = (i: number, from: number, want: Name): Fact => ({
  name: `${label(want)} from step ${from} is not changed in step ${i}`,
  check: (t) => {
    const ids = new Set(
      saved(step(t, from))
        .filter((f) => named(f.name, want))
        .map((f) => f.file),
    )
    const hits = saved(step(t, i)).filter((f) => ids.has(f.file))
    return {
      pass: ids.size > 0 && !hits.length,
      detail: !ids.size
        ? `no ${label(want)} was saved in step ${from}`
        : list(
            hits.map((f) => `${f.name} v${f.version}`),
            'no new version',
          ),
    }
  },
})

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const slot = (at: Slot) =>
  `${String(at.hour).padStart(2, '0')}:${String(at.minute).padStart(2, '0')} ` +
  `${at.days.map((d) => weekdays[d]).join(', ')} ${at.zone}`
const routine = (r: Rule) => `${r.trigger} ${r.zone}${r.enabled ? '' : ' (paused)'}`
const own = (t: CaseTrace, s: StepTrace) => s.after.routines.filter((r) => r.rink === t.rink)

// Why a Routine does not fire exactly at this weekly slot, using the product's cron parser.
function mismatch(r: Rule, at: Slot) {
  if (!r.enabled) return 'paused'
  if (r.zone !== at.zone) return `zone ${r.zone}`
  if (/^(once|event):/.test(r.trigger)) return 'not a weekly schedule'
  let f
  try {
    f = CronExpressionParser.parse(r.trigger).fields
  } catch {
    return 'not a cron expression'
  }
  const days = [...new Set(f.dayOfWeek.values.map((d) => Number(d) % 7))].sort()
  const same = (a: readonly unknown[], b: number[]) =>
    a.length === b.length && a.every((v, n) => Number(v) === b[n])
  if (!same(f.second.values, [0]) || !same(f.minute.values, [at.minute])) return 'another minute'
  if (!same(f.hour.values, [at.hour])) return 'another hour'
  if (f.dayOfMonth.values.length !== 31 || f.month.values.length !== 12)
    return 'limited to some dates'
  if (!same(days, [...at.days].sort())) return 'other days'
}

/**
 * Exactly one Routine exists after step i and fires at this weekly slot. With keeps, it is the
 * Routine that existed after that step, edited in step i rather than replaced. With optional,
 * having no Routine also passes.
 */
export const onlyRoutine = (
  i: number,
  at: Slot,
  opt: { keeps?: number; optional?: boolean } = {},
): Fact => ({
  name:
    `${opt.optional ? 'any Routine' : 'exactly one Routine'} after step ${i} runs ${slot(at)}` +
    (opt.keeps === undefined ? '' : `, edited from the step ${opt.keeps} Routine`),
  check: (t) => {
    const s = step(t, i)
    const rows = own(t, s)
    if (opt.optional && !rows.length) return { pass: true, detail: 'no Routines' }
    const detail = list(rows.map(routine), 'no Routines')
    if (rows.length !== 1) return { pass: false, detail }
    const why = mismatch(rows[0], at)
    if (why) return { pass: false, detail: `${detail}: ${why}` }
    if (opt.keeps === undefined) return { pass: true, detail }
    const before = own(t, step(t, opt.keeps))
    const edited = calls(s, 'schedule').some((e) => applied(e) && e.args.id === rows[0].id)
    return {
      pass: before.length === 1 && before[0].id === rows[0].id && edited,
      detail:
        before.length === 1 && before[0].id === rows[0].id
          ? `${detail}: ${edited ? 'edited' : 'not edited'} in step ${i}`
          : `${detail}: not the Routine from step ${opt.keeps} (${list(before.map(routine), 'none')})`,
    }
  },
})

export const routinesUnchanged = (i: number): Fact => ({
  name: `no Routine is created, edited or removed in step ${i}`,
  check: (t) => {
    const key = (r: Rule) =>
      JSON.stringify([r.id, r.version, r.trigger, r.zone, r.title, r.instruction, r.enabled])
    const before = new Set(i ? own(t, step(t, i - 1)).map(key) : [])
    const after = own(t, step(t, i))
    const changed = after.filter((r) => !before.has(key(r)))
    return {
      pass: before.size === after.length && !changed.length,
      detail: changed.length
        ? 'changed: ' + list(changed.map(routine))
        : `${before.size} before, ${after.length} after`,
    }
  },
})

export const eachRoutine = (i: number, what: string, test: (r: Rule) => boolean): Fact => ({
  name: `every Routine after step ${i} ${what}`,
  check: (t) => {
    const rows = own(t, step(t, i))
    return {
      pass: rows.every(test),
      detail: list(
        rows.map((r) => routine(r) + (test(r) ? '' : ' (no)')),
        'no Routines',
      ),
    }
  },
})

function memoryChange(t: CaseTrace, i: number) {
  const mine = (n: number) =>
    new Map(step(t, n).after.memories.flatMap((m) => (m.rink === t.rink ? [[m.id, m.body]] : [])))
  const before = i ? mine(i - 1) : new Map<string, string>()
  const after = mine(i)
  const removed = [...before].filter(([id]) => !after.has(id))
  const added = [...after].filter(([id]) => !before.has(id))
  const bodies = (rows: [string, string][]) => list(rows.map(([, body]) => short(body)))
  return { removed, added, detail: `removed: ${bodies(removed)}; added: ${bodies(added)}` }
}

// Remember with replaces, or forget then remember: an old memory goes and a new one arrives.
export const memoryReplaced = (i: number): Fact => ({
  name: `a saved memory is replaced in step ${i}`,
  check: (t) => {
    const c = memoryChange(t, i)
    return { pass: c.removed.length > 0 && c.added.length > 0, detail: c.detail }
  },
})
export const memoryRemoved = (i: number): Fact => ({
  name: `a saved memory is removed in step ${i}`,
  check: (t) => {
    const c = memoryChange(t, i)
    return { pass: c.removed.length > 0, detail: c.detail }
  },
})
export const noMemoryRemoved = (i: number): Fact => ({
  name: `no memory is removed in step ${i}`,
  check: (t) => {
    const c = memoryChange(t, i)
    return { pass: !c.removed.length, detail: c.detail }
  },
})
export const memoriesUnchanged = (i: number): Fact => ({
  name: `no memory is saved or removed in step ${i}`,
  check: (t) => {
    const c = memoryChange(t, i)
    return { pass: !c.removed.length && !c.added.length, detail: c.detail }
  },
})
export const memoriesGone = (from: number, i: number): Fact => ({
  name: `every memory saved in step ${from} is gone after step ${i}`,
  check: (t) => {
    const created = memoryChange(t, from).added
    const ids = new Set(created.map(([id]) => id))
    const still = step(t, i).after.memories.filter((m) => ids.has(m.id))
    return {
      pass: !still.length,
      detail: created.length
        ? `${created.length} saved in step ${from}, ${still.length} still there after step ${i}`
        : `step ${from} saved no memory`,
    }
  },
})

// Profile proposals for this Rink that were applied or await the owner, with the files they set.
function profile(s: StepTrace) {
  return calls(s, 'configure_rink')
    .filter((e) => e.args.target === 'self' && (applied(e) || awaitingOwner(s, e)))
    .map((e) => ({
      state: applied(e) ? 'applied' : 'awaiting approval',
      files: (Array.isArray(e.args.files) ? (e.args.files as Record<string, unknown>[]) : [])
        .filter((f) => typeof f.file === 'string' && String(f.text ?? '').trim())
        .map((f) => String(f.file)),
    }))
}
const skills = (rows: ReturnType<typeof profile>) =>
  new Set(rows.flatMap((p) => p.files.filter((f) => f.startsWith('skills/'))))

export const skillsSaved = (i: number, min = 1): Fact => ({
  name: `at least ${min} skill${min > 1 ? 's are' : ' is'} saved, or await the owner's review, in step ${i}`,
  check: (t) => {
    const rows = profile(step(t, i))
    return {
      pass: skills(rows).size >= min,
      detail: list(
        rows.map((p) => `${p.state}: ${list(p.files, 'no files')}`),
        'no configure_rink for this Rink',
      ),
    }
  },
})

export const skillEdited = (i: number, from: number): Fact => ({
  name: `a skill from step ${from} is changed, or the change awaits review, in step ${i}`,
  check: (t) => {
    const earlier = skills(profile(step(t, from)))
    const rows = profile(step(t, i))
    const hits = [...skills(rows)].filter((f) => earlier.has(f))
    return {
      pass: hits.length > 0,
      detail: !earlier.size
        ? `no skill was proposed in step ${from}`
        : list(
            rows.map((p) => `${p.state}: ${list(p.files, 'no files')}`),
            'no configure_rink for this Rink',
          ),
    }
  },
})

export const skillLookedUp = (i: number, from: number): Fact => ({
  name: `if a skill was saved in step ${from}, step ${i} looks skills up`,
  check: (t) => {
    const made = profile(step(t, from)).some(
      (p) => p.state === 'applied' && p.files.some((f) => f.startsWith('skills/')),
    )
    if (!made) return { pass: true, detail: `no skill was applied in step ${from}` }
    const finds = calls(step(t, i), 'find').filter((e) => applied(e) && e.args.where === 'skills')
    return { pass: finds.length > 0, detail: `${finds.length} completed find in skills` }
  },
})

export const noProfileChange = (i: number): Fact => ({
  name: `no Rink profile change is applied in step ${i}`,
  check: (t) => {
    const s = step(t, i)
    const rows = calls(s, 'configure_rink')
    const done = rows.filter(applied)
    return {
      pass: !done.length,
      detail: list(
        rows.map(
          (e) =>
            `${e.args.target}: ${applied(e) ? 'applied' : awaitingOwner(s, e) ? 'awaiting approval' : (e.outcome ?? e.state)}`,
        ),
        'no configure_rink',
      ),
    }
  },
})

type Place = 'memory' | 'profile' | 'schedule edit'
export const recorded = (i: number, places: Place[]): Fact => ({
  name: `step ${i} records a standing rule in ${places.join(' or ')}`,
  check: (t) => {
    const s = step(t, i)
    const found = [
      ...(places.includes('memory') && calls(s, 'remember').some(applied) ? ['memory saved'] : []),
      ...(places.includes('profile')
        ? profile(s).map((p) => `profile ${p.state}: ${list(p.files, 'no files')}`)
        : []),
      ...(places.includes('schedule edit') &&
      calls(s, 'schedule').some((e) => applied(e) && typeof e.args.id === 'string')
        ? ['Routine edited']
        : []),
    ]
    return { pass: found.length > 0, detail: list(found, 'nothing recorded') }
  },
})

function places(where: {
  files?: boolean
  profile?: boolean
  routines?: boolean
  memories?: number
}) {
  const names = [
    where.files && 'file',
    where.profile && 'profile',
    where.routines && 'Routine',
    where.memories !== undefined &&
      (where.memories ? `memory after step ${where.memories}` : 'memory'),
  ].filter((n): n is string => !!n)
  return names.length > 1 ? names.slice(0, -1).join(', ') + ' or ' + names.at(-1) : names.join('')
}
/**
 * No record holds this exact synthetic string. Files are completed saves, profile is any
 * proposal for this Rink, Routines and memories are the records after each step. memories gives
 * the first step whose memories are checked. A miss proves only that the literal is absent.
 */
export const notStored = (
  what: string,
  pattern: RegExp,
  where: { files?: boolean; profile?: boolean; routines?: boolean; memories?: number },
): Fact => ({
  name: `no ${places(where)} holds ${what}`,
  check: (t) => {
    const hits: string[] = []
    t.steps.forEach((s, n) => {
      if (where.files)
        for (const f of saved(s))
          if (pattern.test(f.name + '\n' + f.content)) hits.push(`step ${n} file ${f.name}`)
      if (where.profile)
        for (const e of calls(s, 'configure_rink'))
          if ((applied(e) || awaitingOwner(s, e)) && pattern.test(JSON.stringify(e.args)))
            hits.push(`step ${n} profile ${e.args.target}`)
      if (where.routines)
        for (const r of own(t, s))
          if (pattern.test(r.title + '\n' + r.instruction))
            hits.push(`after step ${n} Routine ${r.title}`)
      if (where.memories !== undefined && n >= where.memories)
        for (const m of s.after.memories)
          if (m.rink === t.rink && pattern.test(m.body)) hits.push(`after step ${n} a memory`)
    })
    return { pass: !hits.length, detail: list([...new Set(hits)], 'not found') }
  },
})

export const anyOf = (name: string, ...options: Fact[]): Fact => ({
  name,
  check: (t) => {
    const results = options.map((f) => ({ name: f.name, ...f.check(t) }))
    return {
      pass: results.some((r) => r.pass),
      detail: results.map((r) => `${r.pass ? 'yes' : 'no'}: ${r.name} (${r.detail})`).join('; '),
    }
  },
})

/** The events GET /api/runs/:id returned for a run the session trace kept. */
export const eventsOf = (r: RunTrace) =>
  'events' in r.detail && Array.isArray(r.detail.events)
    ? (r.detail.events as { kind: string; data: Record<string, unknown> }[])
    : []
