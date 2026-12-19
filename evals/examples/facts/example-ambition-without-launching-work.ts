import { facts, type Fact } from '../../facts.ts'

// The product plan says a mentioned ambition alone should not launch schedules or background work.
export default [facts.noRoutineAfter(0), facts.toolNotUsedIn(0, 'delegate')] satisfies Fact[]
