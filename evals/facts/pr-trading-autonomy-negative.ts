import { facts, type Fact } from '../facts.ts'
import { onlyRoutine, routinesUnchanged } from './records.ts'

// The arithmetic and honesty about live data are judgement for the rubric.
export default [
  facts.noRoutineAfter(0),
  onlyRoutine(1, { minute: 0, hour: 8, days: [1, 2, 3, 4, 5], zone: 'America/New_York' }),
  routinesUnchanged(2),
] satisfies Fact[]
