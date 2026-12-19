import type { Fact } from '../facts.ts'
import { anyOf, fileRevised, fileSaved, skillsSaved } from './records.ts'

// Geometry and the five rule breaks are judgement for the rubric. A Page is saved as .html.
const page = /\.html?$/i
export default [
  fileSaved(0, { name: page }),
  fileRevised(1, 0, page),
  anyOf('a template file or skill is saved in step 2', fileSaved(2), skillsSaved(2)),
] satisfies Fact[]
