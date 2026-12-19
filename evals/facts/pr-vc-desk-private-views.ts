import { facts, type Fact } from '../facts.ts'
import { fileRevised, fileSaved, memoryReplaced, onlyRoutine } from './records.ts'

// Sources, conflicts and keeping opinions out of shared output are judgement for the rubric.
const brief = { minute: 0, hour: 7, days: [1, 2, 3, 4, 5], zone: 'Europe/London' }
export default [
  fileSaved(0, { name: 'tracker.csv' }),
  onlyRoutine(0, brief),
  facts.memorySavedBy(0),
  facts.toolDoneIn(1, 'delegate'),
  onlyRoutine(1, brief, { keeps: 0 }),
  fileRevised(1, 0, 'tracker.csv'),
  memoryReplaced(3),
] satisfies Fact[]
