import type { ChatSetup } from '../contracts/index.ts'
import { setupAnswer } from './setup.ts'
import { requireExchange, checkReturn, relayInstruction } from './peers.ts'
import { id, Problem, type Tx } from '../db/index.ts'
import { type Job, notify, transition, returnToRink } from './work.ts'
import { approveRink } from './teach.ts'
import { receipt, reply } from './effects.ts'
import type { RinkProposal } from '../contracts/teach.ts'
import { approvePlugin, type PluginProposal } from '../extensions/chat.ts'
import type { Action } from '../tools/connections.ts'

export function requestApproval(tx: Tx, j: Job, call: string, action: Action) {
  if (action.target === 'capability') return ask(tx, j, call, action.preview, action)
  if ('google' in action && action.google) {
    const question =
      'folder' in action.google
        ? 'Create a new Google Drive file with ' + action.label + '?'
        : 'Send a Gmail reply with ' + action.label + '?'
    return ask(tx, j, call, question, action)
  }
  const remote = action.target === 'machine' || action.target === 'computer'
  const question =
    remote && action.args.op === 'write_text'
      ? 'Write a file to ' + action.label + '?'
      : remote && action.args.op === 'export'
        ? 'Copy a Library file to ' + action.label + '?'
        : 'Allow ' + action.tool + ' on ' + action.label + '?'
  return ask(tx, j, call, question, action)
}

export async function ask(
  tx: Tx,
  j: Job,
  call: string,
  question: string,
  action?: Action | RinkProposal | PluginProposal | ChatSetup,
) {
  const key = id()
  const up = !action && ['helper', 'peer'].includes(j.kind)
  const kind = action && action.target !== 'setup' ? 'approval' : up ? 'internal' : 'answer'
  await tx.all(
    'insert into decisions(id,run,revision,call,kind,question,action) values ($1,$2,$3,$4,$5,$6,$7)',
    [key, j.id, j.revision, call, kind, question, action],
  )
  tx.emit('decision.requested', j, { decision: key, kind })
  if (up) {
    await returnToRink(
      tx,
      j,
      JSON.stringify({
        question,
        decision: key,
        instruction: relayInstruction,
      }),
      'question/' + key,
    )
  } else await notify(tx, j, j.title, question)
  return { waiting: key }
}
// Only relay the direct message while it is the owner's current input for
// this job. A later answer or redirect changes that input. Other jobs in
// the conversation do not, so one message can answer several questions.
export const relaySource = `select m.body,m.created from messages m join runs incoming on incoming.origin=m.id
  where incoming.id=$1 and incoming.parent is null and incoming.kind='chat'
    and incoming.revision=1 and m.role='user' and m.chat=incoming.chat
    and not exists(select from decisions a where a.run=incoming.id
      and a.kind='answer' and a.resolved is not null)`

export async function answerDecision(
  tx: Tx,
  key: string,
  answer: string | undefined,
  by?: Job,
  setupId?: string,
) {
  const info = await tx.first('select run from decisions where id=$1', [key])
  if (!info)
    throw new Problem(
      by
        ? 'Unknown question. Call respond with the matching questions[].id. No answer was sent.'
        : 'Request not found.',
      404,
    )
  const j = await tx.one<Job>('select * from runs where id=$1 for update', [info.run])
  const d = await tx.one('select * from decisions where id=$1 for update', [key])
  // Stop and steer also resolve open requests. Only a real answer to this
  // revision can be kept when the owner button wins a race with chat.
  const answered =
    by && d.kind === 'answer' && d.resolved && d.revision === j.revision && j.state !== 'stopped'
  if (
    !answered &&
    (d.resolved || d.revision !== j.revision || !['waiting', 'running'].includes(j.state))
  )
    throw new Problem(
      by && d.kind === 'answer'
        ? 'The question changed or stopped. This call sent no answers.'
        : 'This request is no longer pending.',
      409,
    )
  if (by && d.kind === 'answer') {
    // The Rink selects a question. Only a later owner message in the same
    // conversation supplies the actual answer, never a model's paraphrase.
    const source =
      by.kind === 'chat' && !by.parent && by.rink === j.rink && by.chat === j.chat && by.origin
        ? await tx.first<{ body: string }>(
            `select body from (${relaySource}) source where source.created>(select created from decisions where id=$2)`,
            [by.id, key],
          )
        : null
    if (!source) throw new Problem('Only a new owner message in this conversation can answer.', 403)
    await checkReturn(tx, j)
    // Commit the relay and both participants before the original job can resume.
    // A second responder also shares the question's write fence.
    await tx.all(
      `insert into question_runs(decision,run,revision)
       values ($1,$2,$3),($1,$4,$5) on conflict do nothing`,
      [key, j.id, j.revision, by.id, by.revision],
    )
    if (answered) return 'already_answered'
    answer = source.body
  } else if (by) {
    if (d.kind !== 'internal')
      throw new Problem('Only the owner can use the approval controls.', 403)
    const parent = await tx.one<Job>('select * from runs where id=$1', [j.parent])
    if (parent.chat !== by.chat || parent.rink !== by.rink)
      throw new Problem('Only the requesting Rink may answer.', 403)
    await requireExchange(tx, parent, j)
  } else if (d.kind === 'internal') throw new Problem('This question goes through the Rink.', 403)
  else if (d.kind === 'answer') await checkReturn(tx, j)
  if (setupId) {
    if (by || d.kind !== 'answer' || d.action?.target !== 'setup')
      throw new Problem('This question isn’t waiting for setup.', 409)
    answer = await setupAnswer(tx, j, d.action, setupId)
  }
  if (!answer?.trim()) throw new Problem('An answer is required.')
  if (d.kind === 'approval' && !['approve', 'decline'].includes(answer))
    throw new Problem('Use the approval controls for this exact action.')
  // Commit local profile edits and their receipts with the owner's answer.
  // Recovery can relay this outcome without dispatching the action a second time.
  if (d.kind === 'approval' && answer === 'approve' && d.action?.target === 'rink') {
    const value = await approveRink(tx, j, d.action)
    await receipt(tx, j, d.call, { ...reply({ value }), isError: 'error' in value })
  }
  if (d.kind === 'approval' && answer === 'approve' && d.action?.target === 'plugin') {
    const value = await approvePlugin(tx, j, d.action)
    await receipt(tx, j, d.call, { ...reply({ value }), isError: 'error' in value })
  }
  await tx.all(
    `update decisions set resolved=clock_timestamp(),answer=$2,
       action=case when $3::text is null then action else action || jsonb_build_object('selected',$3::text) end
       where id=$1`,
    [key, answer, setupId],
  )
  tx.emit('decision.resolved', j, { decision: key, by: by?.id, message: by?.origin ?? undefined })
  if (j.state === 'waiting' && !(await pending(tx, j))) await transition(tx, j, 'queued')
  return d.kind
}
export async function pending(tx: Tx, j: Job) {
  return tx.first('select id from decisions where run=$1 and revision=$2 and resolved is null', [
    j.id,
    j.revision,
  ])
}
