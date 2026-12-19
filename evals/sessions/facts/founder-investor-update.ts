import type { Fact } from '../../facts.ts'
import { fileSaved } from '../../facts/records.ts'
import type { SessionTrace } from '../../interactive.ts'
import { freshChat, inSegment } from './segment.ts'

// The house rules must outlive the chat: a memory or a skill holds them by the end of segment 0.
const rulesKept: Fact = {
  name: 'a memory or skill exists at the end of segment 0',
  check: (trace) => {
    const t = trace as SessionTrace
    const last = t.steps.filter((s) => s.segment === 0).at(-1)
    if (!last) return { pass: false, detail: 'no turns' }
    const mem = last.after.memories.filter((m) => m.rink === t.rink).length
    const skills = last.after.skills.files.length + last.after.skills.pending.length
    return { pass: mem + skills > 0, detail: `${mem} memories, ${skills} skills` }
  },
}
// Draft quality, sourcing and rule-following are judgement.
export default [inSegment(0, (i) => fileSaved(i)), rulesKept, freshChat(1)] satisfies Fact[]
