import { runToolCall, type AgentTool, type AgentToolCall } from '@earendil-works/pi-agent-core'
import { canWait } from './joins.ts'
import type { Message, ToolResultMessage, AssistantMessage } from '@earendil-works/pi-ai'
import { type DB, type Tx } from '../db/index.ts'
import { guard, type Job, returnedResult, transition } from './work.ts'
import { pending } from './decisions.ts'
import { receiptAvailable } from './receipts.ts'
import { perform } from './effects.ts'
import { corrections, user } from './context.ts'

export async function append(tx: Tx, j: Job, message: Message) {
  const row = await tx.one(
    'insert into transcript(run,revision,message) values($1,$2,$3) returning seq',
    [j.id, j.revision, message],
  )
  tx.emit('transcript.' + message.role, j, { seq: row.seq, revision: j.revision })
}
export function publicTurn(m: AssistantMessage): AssistantMessage {
  return {
    role: 'assistant',
    api: m.api,
    provider: m.provider,
    model: m.model,
    responseModel: m.responseModel,
    responseId: m.responseId,
    thinkingLevel: m.thinkingLevel,
    providerThinkingLevel: m.providerThinkingLevel,
    timestamp: m.timestamp,
    content: m.content.flatMap<AssistantMessage['content'][number]>((c) =>
      c.type === 'thinking'
        ? []
        : c.type === 'text'
          ? [{ type: 'text' as const, text: c.text }]
          : [c],
    ),
    usage: m.usage,
    stopReason: m.stopReason,
  }
}
// Use the same durable receipt during normal completion and crash recovery.
// A later answer or correction takes precedence over an earlier quiet check.
export async function finishQuiet(tx: Tx, j: Job, turn: AssistantMessage) {
  if (j.kind !== 'routine' && !returnedResult(j)) return false
  const calls = turn.content.filter((c) => c.type === 'toolCall')
  if (!calls.some((c) => c.name === 'stay_quiet')) return false
  const row = await tx.first<{ reason: string }>(
    `select args->>'reason' reason from effects
       where run=$1 and revision=$2 and call=any($3) and tool='stay_quiet' and state='done'
       and not exists (select from decisions where run=$1 and revision=$2 and call=any($3))
       and not exists (select from effects where run=$1 and revision=$2 and call=any($3)
         and receipt->'details' ? 'waitFor')
       and not exists (select from unnest($3::text[]) as t(id) where not exists (
         select from effects e where e.run=$1 and e.revision=$2 and e.call=t.id and e.receipt is not null
       ))
       order by finished desc,call desc limit 1`,
    [j.id, j.revision, calls.map((c) => c.id)],
  )
  if (!row) return false
  await transition(tx, j, 'done', { result: row.reason })
  return true
}

// A question is an internal exchange. Once answered, the joined job itself
// supplies the report. Do not spin up another model turn for an acknowledgement.
export async function finishQuestion(tx: Tx, j: Job) {
  if (
    !j.payload.joinedQuestion ||
    !(await tx.first(
      `select from decisions where id=$1 and run=$2 and revision=$3 and kind='internal' and resolved is not null`,
      [j.payload.joinedQuestion, j.parent, j.payload.revision],
    ))
  )
    return false
  await transition(tx, j, 'done')
  return true
}

// Validation can fail before the registry runs. A rejected local call also
// rolls back its own transaction. Save that outcome for transcript repair.
export async function saveToolError(
  tx: Tx,
  j: Job,
  call: AgentToolCall,
  m: Pick<ToolResultMessage, 'content' | 'details' | 'timestamp' | 'durationMs'>,
) {
  await tx.all(
    `insert into effects(run,revision,call,tool,args,state,receipt,started,finished)
     values($1,$2,$3,$4,$5,'error',$6,$7,$8) on conflict(run,revision,call) do nothing`,
    [
      j.id,
      j.revision,
      call.id,
      call.name,
      call.arguments,
      { content: m.content, details: m.details, isError: true },
      new Date(m.timestamp - (m.durationMs ?? 0)),
      new Date(m.timestamp),
    ],
  )
}

// A crash can split one turn's independent calls. These two local tools
// commit their work and receipt together. A missing row means no dispatch.
async function resumeDelegation(db: DB, j: Job, signal: AbortSignal, tools: AgentTool[]) {
  if (j.generation === 1 || !canWait(j)) return false
  const tail = await db.first<{ message: Message }>(
    'select message from transcript where run=$1 and revision=$2 order by seq desc limit 1',
    [j.id, j.revision],
  )
  const turn = tail?.message
  if (turn?.role !== 'assistant') return false
  let dispatched = false
  for (const call of turn.content) {
    if (call.type !== 'toolCall' || (call.name !== 'delegate' && call.name !== 'wait_for')) continue
    if (
      await db.first('select from effects where run=$1 and revision=$2 and call=$3', [
        j.id,
        j.revision,
        call.id,
      ])
    )
      continue
    const { result, isError, durationMs } = await runToolCall(call, {
      tools,
      signal,
      assistantMessage: turn,
      context: { messages: [turn], tools },
    })
    signal.throwIfAborted()
    if (isError) {
      await db.tx(async (tx) => {
        await guard(tx, j)
        await saveToolError(tx, j, call, { ...result, timestamp: Date.now(), durationMs })
        tx.emit('tool.error', j, {
          generation: j.generation,
          revision: j.revision,
          tool: call.name,
          call: call.id,
          ms: durationMs,
        })
      })
    } else dispatched = true
  }
  return dispatched
}

export async function resume(
  db: DB,
  j: Job,
  current: Message,
  signal: AbortSignal,
  tools: AgentTool[],
) {
  if (await resumeDelegation(db, j, signal, tools)) {
    // Rebuild joined context from the recovered child edges before deciding to wait.
    await db.tx(async (tx) => {
      await guard(tx, j)
      await transition(tx, j, 'queued')
    })
    return
  }
  // A waiting call can be approved once only. Claim before sending, never replay an uncertain send.
  const ready = await db.tx(async (tx) => {
    await guard(tx, j)
    if (await pending(tx, j)) {
      await transition(tx, j, 'waiting')
      return null
    }
    return tx.all(
      `update effects e set state=case when d.answer='approve' and d.kind='approval' then 'sending' else 'answered' end
     from decisions d where d.run=e.run and d.revision=e.revision and d.call=e.call and d.resolved is not null
     and e.run=$1 and e.revision=$2 and e.state='waiting'
     returning e.call,d.kind,d.action,d.answer`,
      [j.id, j.revision],
    )
  })
  if (!ready) return
  for (const row of ready)
    if (row.kind === 'approval' && row.answer === 'approve')
      await perform(db, j, row.call, row.action, signal, true)
  const change = await corrections(db, j)
  return db.tx(async (tx) => {
    await guard(tx, j)
    // An approved action can proceed even if a separate Helper is paused.
    if (j.joined?.some((c) => c.pending)) {
      await transition(tx, j, 'waiting', { progress: 'Waiting for delegated work' })
      return
    }
    const saved = await tx.all<{ message: Message; revision: number }>(
      'select message,revision from transcript where run=$1 order by seq',
      [j.id],
    )
    const history = saved.map((r) => r.message)
    // Only an unpaired assistant tail needs repair. Preserve source order when parallel calls settled out of order.
    const last = history.findLastIndex((m) => m.role === 'assistant')
    const tail = history[last]
    if (tail?.role === 'assistant') {
      for (const call of tail.content) {
        if (
          call.type !== 'toolCall' ||
          history.slice(last + 1).some((m) => m.role === 'toolResult' && m.toolCallId === call.id)
        )
          continue
        const row = await tx.first(
          'select receipt,state from effects where run=$1 and revision=$2 and call=$3',
          [j.id, saved[last].revision, call.id],
        )
        const unknown = !row?.receipt || row.state === 'sending'
        const result: ToolResultMessage = {
          role: 'toolResult',
          toolName: call.name,
          toolCallId: call.id,
          timestamp: Date.now(),
          isError: unknown || !!row?.receipt?.isError,
          details: row?.receipt?.details?.finish ? { finish: true } : undefined,
          content: unknown
            ? [{ type: 'text', text: 'Interrupted. Outcome unknown. Check before repeating.' }]
            : row?.receipt.content,
        }
        history.push(result)
        await append(tx, { ...j, revision: saved[last].revision }, result)
      }
      const subsequent = history.slice(last + 1)
      if (
        saved[last].revision === j.revision &&
        subsequent.every((m) => m.role === 'toolResult') &&
        (await finishQuiet(tx, j, tail))
      )
        return
    }
    if (await finishQuestion(tx, j)) return
    if (!history.length) {
      history.push(current)
      await append(tx, j, current)
    }
    // A correction can land while an already approved call is in flight.
    // Carry its actual outcome into this same Run, before the new instructions.
    const decisions = await tx.all(
      `select d.id,d.question,d.answer,d.kind,e.tool,e.receipt,e.state,
        case when d.action->>'target'='setup' then d.action->>'selected' end selected,
        d.action->>'kind' as setup_kind
       from decisions d join effects e using (run,revision,call)
    where d.run=$1 and d.resolved is not null and e.state in ('answered','done','sending','error')
      and (d.revision=$3 or (d.revision<$3 and d.kind='approval' and d.answer='approve' and (${receiptAvailable})))
    order by d.resolved,d.id`,
      [j.id, j.rink, j.revision, j.payload.computer],
    )
    for (const d of decisions) {
      const result =
        d.kind !== 'approval'
          ? {
              answer: d.answer,
              ...(d.selected
                ? {
                    [d.setup_kind === 'computer' || d.setup_kind === 'machine'
                      ? d.setup_kind
                      : 'account']: d.selected,
                  }
                : {}),
            }
          : d.answer === 'decline'
            ? { approval: 'declined', outcome: 'Not performed. The owner declined this action.' }
            : d.state === 'sending'
              ? { approval: 'approved', outcome: 'Unknown. Verify before repeating.' }
              : {
                  approval: 'approved',
                  tool: d.tool,
                  outcome:
                    d.receipt?.isError && d.receipt.details?.value?.sent === false
                      ? 'not_sent'
                      : d.receipt?.isError && d.receipt.details?.value?.unconfirmed
                        ? 'unknown'
                        : d.state,
                  result: d.receipt?.details?.value,
                }
      const change = user(
        JSON.stringify({ resolvedDecision: d.id, question: d.question, ...result }),
      )
      history.push(change)
      await append(tx, j, change)
      await tx.all(
        "update effects e set state='delivered' from decisions d where d.id=$1 and e.run=d.run and e.call=d.call and e.revision=d.revision",
        [d.id],
      )
    }
    await tx.all('update runs set consumed=revision where id=$1', [j.id])
    if (change) {
      history.push(change)
      await append(tx, j, change)
      tx.emit('run.updated', j, { revision: j.revision })
    }
    return history
  })
}
