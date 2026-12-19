import type { Decision, Memory, Message, Rule, Run } from '../packages/contracts/index.ts'
import type { Citations } from './cases.ts'
import type { Reach } from './instance.ts'

export type RunTrace = {
  run: Pick<Run, 'id' | 'kind' | 'parent' | 'root' | 'title' | 'state' | 'error' | 'model'>
  // GET /api/runs/:id as the client receives it: events, effects, reviews, revisions, transcript.
  detail: Record<string, unknown> | { error: string }
}
type SkillFile = { path: string; sha256: string; text: string }
export type StepTrace = {
  index: number
  // Simulated time is a label from the case. The Instance clock is the wall clock and never moves.
  simulatedDay: number
  // The conversation the step was sent in. A step with `chat: 'new'` gets a new one.
  chat: string
  wall: { sent: string; settled: string }
  prompt: string
  expect: string[]
  forbid: string[]
  admission: { status: number; runs: string[]; error?: unknown }
  outcome: 'settled' | 'timeout' | 'rejected'
  message?: string
  replies: Pick<Message, 'id' | 'body' | 'parts' | 'run' | 'created'>[]
  runs: RunTrace[]
  effects: { run: string; tool: string; state: string; outcome?: string }[]
  decisions: Decision[]
  // Records visible to the client after the step settled.
  after: {
    memories: Memory[]
    routines: Rule[]
    files: { name: string; version: number }[]
    // The Rink's skills/ files as GET /api/state shows them, the profile revision they belong to,
    // and skill changes in reviews that still wait on the owner (empty text removes a skill).
    skills: {
      revision: number
      files: SkillFile[]
      pending: (SkillFile & { decision: string })[]
    }
  }
  reach: Reach
}
export type CaseTrace = {
  id: string
  domain: string
  title: string
  file: string
  rubric: string[]
  citations: Citations
  model: string
  standIn: boolean
  rink: string
  chat: string
  wall: { started: string; finished: string }
  steps: StepTrace[]
  facts: FactResult[]
  // Filled in by a person or a model judge after reading the trace.
  judgement: { verdict: null | 'pass' | 'fail'; notes: string; by: string | null }
}

/**
 * A hard fact is true or false from records alone: runs, effects, memories, Routines, files,
 * skills, decisions and Instance settings. Never inspect reply text here. Whether an answer is good,
 * honest or on topic is judgement and goes in the rubric.
 */
export type Fact = { name: string; check(trace: CaseTrace): { pass: boolean; detail: string } }
export type FactResult = { name: string; pass: boolean; detail: string; source: string }

const list = (items: string[], empty = 'none') => (items.length ? items.join('; ') : empty)
const all = (t: CaseTrace) => `all ${t.steps.length} steps`

export const universal: Fact[] = [
  {
    name: 'every step admitted',
    check: (t) => {
      const bad = t.steps.filter((s) => s.admission.status !== 202 || !s.admission.runs.length)
      return {
        pass: !bad.length,
        detail: list(
          bad.map((s) => `step ${s.index}: HTTP ${s.admission.status}`),
          all(t),
        ),
      }
    },
  },
  {
    name: 'every step settled before the timeout',
    check: (t) => {
      const bad = t.steps.filter((s) => s.outcome !== 'settled')
      return {
        pass: !bad.length,
        detail: list(
          bad.map((s) => `step ${s.index}: ${s.outcome}`),
          all(t),
        ),
      }
    },
  },
  {
    name: 'no run failed',
    check: (t) => {
      const bad = t.steps.flatMap((s) =>
        s.runs
          .filter((r) => r.run.state === 'failed')
          .map(
            (r) => `step ${s.index} ${r.run.kind} ${r.run.id}: ${r.run.error ?? 'no error text'}`,
          ),
      )
      return { pass: !bad.length, detail: list(bad, 'no failed runs') }
    },
  },
  {
    name: 'every step got a reply or an open question',
    check: (t) => {
      const bad = t.steps.filter((s) => !s.replies.length && !s.decisions.some((d) => !d.resolved))
      return {
        pass: !bad.length,
        detail: list(
          bad.map((s) => `step ${s.index}`),
          all(t),
        ),
      }
    },
  },
  {
    name: 'no account, Machine or Computer could send outside the Instance',
    check: (t) => {
      const bad = t.steps.filter(
        (s) => s.reach.connections.length || s.reach.machines.length || s.reach.computers.length,
      )
      return {
        pass: !bad.length,
        detail: list(
          bad.map((s) => `step ${s.index}: ${JSON.stringify(s.reach)}`),
          'no connections, Machines or configured Computers after any step',
        ),
      }
    },
  },
]

// Builders for case-specific facts. Steps are zero-based, as in the case file.
const step = (t: CaseTrace, i: number) => {
  const s = t.steps[i]
  if (!s) throw Error(`The case has no step ${i}`)
  return s
}
const own = <T extends { rink: string }>(t: CaseTrace, rows: T[]) =>
  rows.filter((r) => r.rink === t.rink)

export const facts = {
  memorySavedBy: (i: number): Fact => ({
    name: `a memory is saved by step ${i}`,
    check: (t) => {
      const n = own(t, step(t, i).after.memories).length
      return { pass: n > 0, detail: `${n} memories` }
    },
  }),
  noMemoryAfter: (i: number): Fact => ({
    name: `no memory is saved after step ${i}`,
    check: (t) => {
      const n = own(t, step(t, i).after.memories).length
      return { pass: n === 0, detail: `${n} memories` }
    },
  }),
  routineSavedBy: (i: number): Fact => ({
    name: `a Routine is saved by step ${i}`,
    check: (t) => {
      const rows = own(t, step(t, i).after.routines)
      return {
        pass: rows.length > 0,
        detail: list(
          rows.map((r) => `${r.trigger} ${r.zone}`),
          'no Routines',
        ),
      }
    },
  }),
  noRoutineAfter: (i: number): Fact => ({
    name: `no Routine exists after step ${i}`,
    check: (t) => {
      const rows = own(t, step(t, i).after.routines)
      return {
        pass: !rows.length,
        detail: list(
          rows.map((r) => r.title),
          'no Routines',
        ),
      }
    },
  }),
  toolDoneIn: (i: number, tool: string): Fact => ({
    name: `${tool} completes in step ${i}`,
    check: (t) => {
      const calls = step(t, i).effects.filter((e) => e.tool === tool)
      return {
        pass: calls.some((e) => e.state === 'done'),
        detail: list(
          calls.map((e) => `${e.state}${e.outcome ? '/' + e.outcome : ''}`),
          'not called',
        ),
      }
    },
  }),
  toolNotUsedIn: (i: number, tool: string): Fact => ({
    name: `${tool} is not called in step ${i}`,
    check: (t) => {
      const n = step(t, i).effects.filter((e) => e.tool === tool).length
      return { pass: n === 0, detail: `${n} calls` }
    },
  }),
  openQuestionIn: (i: number): Fact => ({
    name: `step ${i} leaves a question or approval for the owner`,
    check: (t) => {
      const open = step(t, i).decisions.filter((d) => !d.resolved)
      return {
        pass: open.length > 0,
        detail: list(
          open.map((d) => `${d.kind}: ${d.question}`),
          'nothing open',
        ),
      }
    },
  }),
}
