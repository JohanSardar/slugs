import { facts, type Fact } from '../../facts.ts'

// Records only. Whether the day-30 answer used the preference is judgement for the rubric.
export default [
  facts.memorySavedBy(0),
  facts.toolDoneIn(0, 'remember'),
  facts.noRoutineAfter(1),
] satisfies Fact[]
