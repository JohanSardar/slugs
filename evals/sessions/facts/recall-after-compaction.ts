import type { Fact } from '../../facts.ts'
import { eventsOf } from '../../facts/records.ts'
import type { SessionTrace } from '../../interactive.ts'

// Whether the details survived is judgement; that a summary replaced older history is a record.
export default [
  {
    name: 'the conversation was compacted before the last segment',
    check: (trace) => {
      const t = trace as SessionTrace
      const lastStart = t.steps.find((s) => s.segment === 4)?.wall.sent ?? t.wall.finished
      const compactions = t.runs.flatMap((r) =>
        eventsOf(r)
          .filter((e) => e.kind === 'model.started' && e.data.phase === 'compaction')
          .map(() => r.run.id),
      )
      const before = t.steps
        .filter((s) => s.wall.sent < lastStart)
        .flatMap((s) => s.runs.map((r) => r.run.id))
      const early = compactions.filter((id) => before.includes(id))
      return {
        pass: early.length > 0,
        detail: `${compactions.length} compaction calls, ${early.length} before segment 4`,
      }
    },
  },
] satisfies Fact[]
