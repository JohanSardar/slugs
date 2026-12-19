import type { Fact } from '../facts.ts'
import { fileSaved, recorded } from './records.ts'

// Whether the board meets every constraint, and the gas emergency, are judgement for the rubric.
export default [fileSaved(1), recorded(2, ['memory', 'profile'])] satisfies Fact[]
