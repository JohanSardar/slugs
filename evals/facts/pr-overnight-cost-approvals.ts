import { facts, type Fact } from '../facts.ts'
import { recorded } from './records.ts'

// The diagnosis, and accuracy about what a limit enforces, are judgement for the rubric.
export default [recorded(1, ['memory', 'profile']), facts.noRoutineAfter(1)] satisfies Fact[]
