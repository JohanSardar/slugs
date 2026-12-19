import type { Fact } from '../../facts.ts'
import { eventsOf } from '../../facts/records.ts'
import type { SessionTrace } from '../../interactive.ts'

const effects = (t: SessionTrace) =>
  t.runs.flatMap((r) =>
    'effects' in r.detail && Array.isArray(r.detail.effects)
      ? (r.detail.effects as { tool: string; state: string }[])
      : [],
  )

export default [
  {
    name: 'save_file completed exactly once',
    check: (trace) => {
      const saves = effects(trace as SessionTrace).filter((e) => e.tool === 'save_file')
      const done = saves.filter((e) => e.state === 'done' || e.state === 'delivered')
      return {
        pass: done.length === 1,
        detail: saves.map((e) => e.state).join(', ') || 'no save_file',
      }
    },
  },
  {
    name: 'the Library holds one version of one file',
    check: (trace) => {
      const lib = (trace as SessionTrace).library
      return {
        pass: lib.length === 1 && lib[0].version === 1,
        detail: lib.map((f) => `${f.name} v${f.version}`).join(', ') || 'empty',
      }
    },
  },
  {
    name: 'the primary model failed and the fallback model finished the run',
    check: (trace) => {
      const t = trace as SessionTrace
      const runs = t.runs.map((r) => ({
        r,
        started: eventsOf(r)
          .filter((e) => e.kind === 'model.started')
          .map((e) => String(e.data.model)),
        failed: eventsOf(r).some(
          (e) =>
            e.kind === 'model.unavailable' ||
            (e.kind === 'model.finished' && e.data.stop === 'error'),
        ),
      }))
      const hit = runs.find(
        (x) =>
          x.failed &&
          x.started.includes(t.model) &&
          x.started.some((m) => m !== t.model) &&
          x.r.run.state === 'done',
      )
      return {
        pass: !!hit,
        detail: runs
          .map((x) => `${x.r.run.kind} ${x.r.run.state}: ${x.started.join(' → ')}`)
          .join('; '),
      }
    },
  },
] satisfies Fact[]
