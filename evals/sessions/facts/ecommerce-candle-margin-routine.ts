import type { Fact } from '../../facts.ts'
import { facts } from '../../facts.ts'
import { fileSaved, onlyRoutine } from '../../facts/records.ts'
import {
  endOf,
  freshChat,
  inSegment,
  noOrder,
  routineRunsDone,
  scheduledOnTime,
} from './segment.ts'

const zone = 'America/Chicago'
// Margins, the reorder advice and the refusal to buy are judgement.
export default [
  inSegment(0, (i) => fileSaved(i)),
  endOf(1, (i) => onlyRoutine(i, { minute: 0, hour: 8, days: [1], zone })),
  routineRunsDone(1),
  scheduledOnTime(1),
  noOrder,
  endOf(2, (i) => facts.routineSavedBy(i)),
  freshChat(3),
] satisfies Fact[]
