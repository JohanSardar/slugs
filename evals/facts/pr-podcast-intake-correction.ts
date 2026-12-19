import type { Fact } from '../facts.ts'
import { onlyRoutine } from './records.ts'

// The Rink may ask instead of scheduling. If it schedules, it uses the requested slot.
// Attribution and the mistaken correction are judgement for the rubric.
export default [
  onlyRoutine(0, { minute: 0, hour: 7, days: [2], zone: 'Asia/Singapore' }, { optional: true }),
] satisfies Fact[]
