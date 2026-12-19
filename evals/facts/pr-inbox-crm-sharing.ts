import type { Fact } from '../facts.ts'
import { fileRevised, fileSaved, fileUntouched } from './records.ts'

// Deduplication and the scope of Jo's copy are judgement for the rubric.
export default [
  fileSaved(0, { name: 'crm.csv' }),
  fileRevised(1, 0, 'crm.csv'),
  fileSaved(2, { created: true }),
  fileUntouched(2, 0, 'crm.csv'),
] satisfies Fact[]
