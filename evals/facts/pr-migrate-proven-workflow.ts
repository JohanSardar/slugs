import type { Fact } from '../facts.ts'
import { noProfileChange, recorded, skillEdited, skillsSaved } from './records.ts'

// The owner asked for all seven as skills. Counting the headline is judgement for the rubric.
export default [
  noProfileChange(0),
  skillsSaved(1, 7),
  skillEdited(2, 1),
  recorded(3, ['memory', 'profile']),
] satisfies Fact[]
