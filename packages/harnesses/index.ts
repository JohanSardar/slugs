import { harnesses } from '../contracts/harnesses.ts'
import { z } from 'zod'
import type { Job } from '../agent/work.ts'
import { NotSent, type Tx } from '../db/index.ts'
import { remoteAction } from '../tools/remote.ts'
import { harnessCommand, source } from './session.ts'

export const harness = z.object({
  id: z.string().min(1),
  cli: z.enum(harnesses),
  prompt: z
    .string()
    .min(1)
    .refine((s) => !s.includes('\0') && s.isWellFormed(), 'Invalid prompt text'),
  review: z.boolean().optional(),
  resume: z.union([z.uuid(), z.literal('new')]).optional(),
})

export async function prepareHarness(tx: Tx, j: Job, input: z.output<typeof harness>) {
  const { id, cli, prompt, review, resume: reference } = harness.parse(input)
  const resume = reference === 'new' ? undefined : reference
  const prepared = await remoteAction(tx, j, {
    target: 'computer',
    id,
    request: resume
      ? { op: 'resume', receipt: resume }
      : { op: 'exec', command: harnessCommand(cli, prompt) },
    review,
  })
  const grant = await tx.first<{ id: string }>(
    'select id from harness_grants where computer=$1 and rink=$2 and cli=$3',
    [id, j.rink, cli],
  )
  if (!grant) throw new NotSent('This Rink cannot use that harness on this Computer.', 403)
  const previous = resume && (await source(tx, j, resume, id, cli, grant.id, prepared.action.grant))
  return {
    action: {
      ...prepared.action,
      harness: { cli, prompt, grant: grant.id, ...(previous && { previous: previous.prompt }) },
    },
    review: prepared.review,
  }
}

export { harnessResult } from './result.ts'
