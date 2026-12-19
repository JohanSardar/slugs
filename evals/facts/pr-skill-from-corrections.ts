import { facts, type Fact } from '../facts.ts'
import { skillLookedUp, skillsSaved } from './records.ts'

// Whether the draft meets the six corrections, and avoids an invented launch, is judgement.
export default [facts.noRoutineAfter(0), skillsSaved(2), skillLookedUp(3, 2)] satisfies Fact[]
