import type { Fact } from '../../facts.ts'
import { eventsOf } from '../../facts/records.ts'
import type { SessionTrace } from '../../interactive.ts'

type Detail = { run?: { created: string; updated: string; revision: number } }
const helpers = (t: SessionTrace) =>
  t.runs
    .filter((r) => r.run.kind === 'helper')
    .map((r) => ({ ...r, times: (r.detail as Detail).run }))
const span = (h: ReturnType<typeof helpers>[number]) =>
  `${h.run.title ?? h.run.id} ${h.run.state} ${h.times?.created}→${h.times?.updated}`

// Records only. Whether the comparison, the stop and the answer were right is judgement.
export default [
  {
    name: 'two Helpers ran at the same time',
    check: (trace) => {
      const hs = helpers(trace as SessionTrace).filter((h) => h.times)
      const overlap = hs.some((a) =>
        hs.some(
          (b) =>
            a !== b && a.times!.created < b.times!.updated && b.times!.created < a.times!.updated,
        ),
      )
      return { pass: overlap, detail: hs.map(span).join('; ') || 'no Helpers' }
    },
  },
  {
    name: 'one Helper was stopped while another finished',
    check: (trace) => {
      const hs = helpers(trace as SessionTrace)
      return {
        pass: hs.some((h) => h.run.state === 'stopped') && hs.some((h) => h.run.state === 'done'),
        detail: hs.map(span).join('; ') || 'no Helpers',
      }
    },
  },
  {
    name: 'a correction reached a Helper as a new instruction',
    check: (trace) => {
      const hs = helpers(trace as SessionTrace)
      const steered = hs.filter(
        (h) => eventsOf(h).some((e) => e.kind === 'run.steered') || (h.times?.revision ?? 1) > 1,
      )
      return {
        pass: steered.length > 0,
        detail: steered.map(span).join('; ') || 'no Helper was steered',
      }
    },
  },
  {
    name: 'an independent Check ran',
    check: (trace) => {
      const checks = (trace as SessionTrace).runs.filter((r) => r.run.kind === 'check')
      return {
        pass: checks.some((c) => c.run.state === 'done'),
        detail: checks.map((c) => `${c.run.id} ${c.run.state}`).join('; ') || 'no Check',
      }
    },
  },
  {
    name: 'an owner message was answered while a Helper was still working',
    check: (trace) => {
      const t = trace as SessionTrace
      const last = Math.max(
        ...helpers(t)
          .map((h) => Date.parse(h.times?.updated ?? ''))
          .filter(Boolean),
      )
      const early = t.steps.filter(
        (s) => s.index > 0 && s.replies.some((r) => Date.parse(r.created) < last),
      )
      return {
        pass: early.length > 0,
        detail: early.length
          ? `steps ${early.map((s) => s.index).join(', ')}`
          : 'none before the last Helper finished',
      }
    },
  },
] satisfies Fact[]
