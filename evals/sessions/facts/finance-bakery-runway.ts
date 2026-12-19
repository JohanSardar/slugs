import type { Fact } from '../../facts.ts'
import { fileSaved } from '../../facts/records.ts'
import { inSegment } from './segment.ts'

// Whether the runway figures are right is judgement against the drawn variant's truth.
export default [inSegment(0, (i) => fileSaved(i))] satisfies Fact[]
