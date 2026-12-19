import { evidence as collectEvidence } from './evidence.ts'
import type { Tx } from '../db/index.ts'
import type { Job } from './work.ts'
import { z } from 'zod'

export const assessment = z.object({
  verdict: z.enum(['verified', 'incomplete', 'uncertain']),
  details: z.string().min(1),
})

// Only the Check judges the outcome. The store records what was actually available
// at the reviewed revision, even when the provider returns ordinary prose.
export async function recordReview(tx: Tx, check: Job, source: Job, text: string) {
  const decision = await tx.first(
    "select args from effects where run=$1 and revision=$2 and tool='review' and state='done' order by finished desc limit 1",
    [check.id, check.revision],
  )
  const result = decision
    ? assessment.parse(decision.args)
    : { verdict: 'uncertain', details: text }
  const evidence = (await collectEvidence(tx, check)).map(({ call, hash, facts }) => ({
    call,
    hash,
    ...facts,
  }))
  await tx.all(
    'insert into reviews(reviewer,source,revision,verdict,details,evidence) values($1,$2,$3,$4,$5,$6)',
    [
      check.id,
      source.id,
      source.revision,
      result.verdict,
      result.details,
      JSON.stringify(evidence),
    ],
  )
  tx.emit('review.recorded', source, {
    reviewer: check.id,
    revision: source.revision,
    verdict: result.verdict,
  })
  return {
    ...result,
    files: evidence
      .filter((e) => e.artifact && e.hash)
      .map((e) => ({ ...e.artifact, latest: e.latest })),
  }
}
