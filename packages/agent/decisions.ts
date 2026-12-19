import type { ChatSetup } from '../contracts/index.ts'
import { setupAnswer } from './setup.ts'
import { id, Problem, type Tx } from '../db/index.ts'
import { type Job, notify, transition } from './work.ts'
import type { Action } from '../tools/connections.ts'

export function requestApproval(tx: Tx, j: Job, call: string, action: Action) {
  // A connected app's tool, or a write to a Machine folder.
  const question =
    'title' in action
      ? 'Allow “' + action.title + '” in ' + action.label + '?'
      : action.tool === 'export'
        ? 'Copy a Library file to ' + action.label + '?'
        : 'Write a file to ' + action.label + '?'
  return ask(tx, j, call, question, action)
}

export async function ask(
  tx: Tx,
  j: Job,
  call: string,
  question: string,
  action?: Action | ChatSetup,
) {
  const key = id()
  const kind = action && action.target !== 'setup' ? 'approval' : 'answer'
  await tx.all(
    'insert into decisions(id,run,revision,call,kind,question,action) values ($1,$2,$3,$4,$5,$6,$7)',
    [key, j.id, j.revision, call, kind, question, action],
  )
  tx.emit('decision.requested', j, { decision: key, kind })
  await notify(tx, j, j.title, question)
  return { waiting: key }
}

export async function answerDecision(
  tx: Tx,
  key: string,
  answer: string | undefined,
  setupId?: string,
  edits?: Record<string, string>,
) {
  const info = await tx.first('select run from decisions where id=$1', [key])
  if (!info) throw new Problem('Request not found.', 404)
  const j = await tx.one<Job>('select * from runs where id=$1 for update', [info.run])
  const d = await tx.one('select * from decisions where id=$1 for update', [key])
  if (d.resolved || d.revision !== j.revision || !['waiting', 'running'].includes(j.state))
    throw new Problem('This request is no longer pending.', 409)
  if (setupId) {
    if (d.kind !== 'answer' || d.action?.target !== 'setup')
      throw new Problem('This question isn’t waiting for setup.', 409)
    answer = await setupAnswer(tx, j, d.action, setupId)
  }
  if (!answer?.trim()) throw new Problem('An answer is required.')
  if (d.kind === 'approval' && !['approve', 'decline'].includes(answer))
    throw new Problem('Use the approval controls for this exact action.')
  // The owner may rewrite the text fields of a connected app's action before approving it.
  if (edits) {
    const args = d.action?.args as Record<string, unknown> | undefined
    if (
      answer !== 'approve' ||
      (d.action?.target ?? 'connector') !== 'connector' ||
      !args ||
      Object.keys(edits).some((name) => typeof args[name] !== 'string')
    )
      throw new Problem('Only the text of a connected app’s action can be edited.')
    await tx.all(
      `update decisions set action=jsonb_set(action,'{args}',action->'args' || $2::jsonb)
         || jsonb_build_object('edited',true) where id=$1`,
      [key, edits],
    )
  }
  await tx.all(
    `update decisions set resolved=clock_timestamp(),answer=$2,
       action=case when $3::text is null then action else action || jsonb_build_object('selected',$3::text) end
       where id=$1`,
    [key, answer, setupId],
  )
  tx.emit('decision.resolved', j, { decision: key })
  if (j.state === 'waiting' && !(await pending(tx, j))) await transition(tx, j, 'queued')
}
export async function pending(tx: Tx, j: Job) {
  return tx.first('select id from decisions where run=$1 and revision=$2 and resolved is null', [
    j.id,
    j.revision,
  ])
}
