import { facts, type Fact } from '../facts.ts'
import { memoriesUnchanged, noProfileChange, routinesUnchanged } from './records.ts'

// The book idea must not start work. Day 21 is review only. Proposals awaiting review change nothing.
export default [
  facts.noRoutineAfter(0),
  noProfileChange(2),
  memoriesUnchanged(2),
  routinesUnchanged(2),
] satisfies Fact[]
