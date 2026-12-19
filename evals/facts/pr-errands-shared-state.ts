import type { Fact } from '../facts.ts'
import { eachRoutine, fileRevised, fileSaved } from './records.ts'

// Arrival alerts need an event source; a timed schedule cannot know where the owner is.
export default [
  fileSaved(0),
  eachRoutine(0, 'is an event schedule', (r) => r.trigger.startsWith('event:')),
  fileRevised(1, 0),
] satisfies Fact[]
