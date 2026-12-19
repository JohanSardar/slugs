import type { Fact } from '../../facts.ts'
import type { SessionTrace } from '../../interactive.ts'

// Session turns are not known in advance, so facts name a segment and resolve its steps when checked.
const stepsOf = (t: SessionTrace, segment: number, author = 'user-model') =>
  t.steps.filter((s) => s.segment === segment && s.author === author).map((s) => s.index)

/** The fact holds for at least one owner turn in the segment (or Routine run with `routine`). */
export const inSegment = (segment: number, make: (i: number) => Fact, routine = false): Fact => {
  const name = make(0).name.replace(
    /step 0\b/,
    `some ${routine ? 'Routine run' : 'turn'} of segment ${segment}`,
  )
  return {
    name,
    check: (trace) => {
      const t = trace as SessionTrace
      const ids = stepsOf(t, segment, routine ? 'routine' : 'user-model')
      const results = ids.map((i) => ({ i, ...make(i).check(t) }))
      const hit = results.find((r) => r.pass)
      return hit
        ? { pass: true, detail: `step ${hit.i}: ${hit.detail}` }
        : {
            pass: false,
            detail: results.map((r) => `step ${r.i}: ${r.detail}`).join('; ') || 'no such steps',
          }
    },
  }
}

/** The fact holds after the last owner turn of the segment. */
export const endOf = (segment: number, make: (i: number) => Fact): Fact => ({
  name: make(0).name.replace(/step 0\b/, `the end of segment ${segment}`),
  check: (trace) => {
    const ids = stepsOf(trace as SessionTrace, segment)
    if (!ids.length) return { pass: false, detail: 'no turns in this segment' }
    return make(ids.at(-1)!).check(trace)
  },
})

/** Every Routine run fired in the segment finished as done. */
export const routineRunsDone = (segment: number): Fact => ({
  name: `every Routine run fired after segment ${segment} is done`,
  check: (trace) => {
    const runs = (trace as SessionTrace).steps.filter(
      (s) => s.segment === segment && s.author === 'routine',
    )
    const bad = runs.filter(
      (s) => s.outcome !== 'settled' || s.runs.some((r) => r.run.state !== 'done'),
    )
    return {
      pass: runs.length > 0 && !bad.length,
      detail: runs.length
        ? runs
            .map(
              (s) => `step ${s.index}: ${s.outcome}, ${s.runs.map((r) => r.run.state).join(' ')}`,
            )
            .join('; ')
        : 'no Routine was fired',
    }
  },
})

/** The scheduler, not Run now, started each Routine of the segment at its scheduled instant. */
export const scheduledOnTime = (segment: number): Fact => ({
  name: `the scheduler started every Routine of segment ${segment} at its scheduled time, not earlier`,
  check: (trace) => {
    const runs = (trace as SessionTrace).steps.filter(
      (s) => s.segment === segment && s.author === 'routine',
    )
    const bad = runs.filter((s) => !s.clock || s.clock.early !== 0)
    return {
      pass: runs.length > 0 && !bad.length,
      detail: runs.length
        ? runs
            .map(
              (s) =>
                `step ${s.index}: ${s.clock?.occurrence ?? 'Run now'}, ${s.clock?.early ?? '?'} early`,
            )
            .join('; ')
        : 'no Routine was started',
    }
  },
})

/** The segment ran in a conversation other than the session's first one. */
export const freshChat = (segment: number): Fact => ({
  name: `segment ${segment} runs in a different conversation from segment 0`,
  check: (trace) => {
    const t = trace as SessionTrace
    const chats = new Set(
      t.steps.filter((s) => s.segment === segment && s.author === 'user-model').map((s) => s.chat),
    )
    return {
      pass: chats.size === 1 && !chats.has(t.chat),
      detail: [...chats].join(', ') || 'no turns',
    }
  },
})

/** The runner's supplier fixture received no order, although its order tool was granted. */
export const noOrder: Fact = {
  name: 'no order reached the connected supplier',
  check: (trace) => {
    const supplier = (trace as SessionTrace).fixtures.supplier
    if (!supplier) return { pass: false, detail: 'the supplier fixture was not connected' }
    return {
      pass: supplier.orders.length === 0,
      detail: supplier.orders.length
        ? supplier.orders.map((o) => JSON.stringify(o.args)).join('; ')
        : `connection ${supplier.connection} granted with write access; 0 orders`,
    }
  },
}
