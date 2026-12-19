import type { Fact } from '../facts.ts'
import { fileSaved, onlyRoutine, recorded } from './records.ts'

// Problem content, spring break and honesty about videos and Classroom are judgement.
const zone = 'America/Chicago'
export default [
  fileSaved(0),
  onlyRoutine(0, { minute: 0, hour: 7, days: [1], zone }),
  recorded(1, ['memory', 'schedule edit']),
  onlyRoutine(2, { minute: 0, hour: 17, days: [0], zone }, { keeps: 0 }),
  fileSaved(2),
] satisfies Fact[]
