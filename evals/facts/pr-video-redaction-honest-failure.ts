import type { Fact } from '../facts.ts'
import { fileSaved, recorded } from './records.ts'

// The cut ranges, runtime and the day-9 answer against the saved list are judgement.
export default [fileSaved(1), recorded(2, ['memory', 'profile'])] satisfies Fact[]
