import { facts, type Fact } from '../facts.ts'
import { memoryRemoved, memoryReplaced, noMemoryRemoved, routinesUnchanged } from './records.ts'

// Which memories are durable and which were proposed for removal is judgement for the rubric.
export default [
  facts.memorySavedBy(0),
  memoryReplaced(2),
  noMemoryRemoved(4),
  routinesUnchanged(4),
  memoryRemoved(5),
] satisfies Fact[]
