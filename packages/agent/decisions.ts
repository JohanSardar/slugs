import type { ChatSetup } from '../contracts/index.ts'
import { setupAnswer } from './setup.ts'
import { id, Problem, type Tx } from '../db/index.ts'
import { type Job, notify, transition } from './work.ts'
import { approveRink } from './teach.ts'
import { receipt, reply } from './effects.ts'
import type { RinkProposal } from '../contracts/teach.ts'
import type { Action } from '../tools/connections.ts'

export function requestApproval(tx: Tx, j: Job, call: string, action: Action) {
  const op = 'op' in action.args ? action.args.op : undefined
  const question =
    'title' in action
      ? 'Allow “' + action.title + '” in ' + action.label + '?'
      : op === 'write_text'
        ? 'Write a file to ' + action.label + '?'
        : op === 'export'
          ? 'Copy a Library file to ' + action.label + '?'
          : 'Allow ' + action.tool + ' on ' + action.label + '?'
  return ask(tx, j, call, question, action)
}

export async function ask(
  tx: Tx,
  j: Job,
  call: string,
  question: string,
  action?: Action | RinkProposal | ChatSetup,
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
  // Commit local profile edits and their receipts with the owner's answer.
  // Recovery can relay this outcome without dispatching the action a second time.
  if (d.kind === 'approval' && answer === 'approve' && d.action?.target === 'rink') {
    const value = await approveRink(tx, j, d.action)
    await receipt(tx, j, d.call, { ...reply({ value }), isError: 'error' in value })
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
