import {
  runAgentLoopContinue,
  type AgentEvent,
  type AgentRequestUpdate,
  type PrepareRequestContext,
} from '@earendil-works/pi-agent-core'
import {
  PI_AI_VERSION,
  createInitialSystemMessage,
  getSupportedThinkingLevels,
  type Api,
  type AssistantMessage,
  type Context,
  type Message,
  type Model,
  type ProviderResponse,
  type ToolResultMessage,
  type ModelThinkingLevel,
} from '@earendil-works/pi-ai'
import { type DB, type Tx, Problem, digest } from '../db/index.ts'
import { modelProvider, type Chat, type Rink, type Part } from '../contracts/index.ts'
import type { openModels } from '../models/index.ts'
import { staleRoutine } from '../routines/index.ts'
import { assemble } from './context.ts'
import { budgetOf, inputLimit, fitHistory } from './checkpoints.ts'
import { closedEnds, fitWork, type Work } from './working.ts'
import { estimateMessageTokens, estimateTextTokens } from './estimate.ts'
import { makeTools } from './tools.ts'
import {
  append,
  publicTurn,
  resume,
  finishQuiet,
  finishQuestion,
  saveToolError,
} from './recovery.ts'
import {
  guard,
  lockRun,
  complete,
  Stale,
  type Job,
  transition,
  notify,
  yieldToOwner,
  returnedResult,
} from './work.ts'
import { pending } from './decisions.ts'
import type { Output } from './effects.ts'
import { routing } from './routing.ts'
import { distinctCalls } from './calls.ts'
import { choice, selection, type Candidate } from './selection.ts'
import { hostedSearch } from '../models/search.ts'

export type ProviderAccess = Awaited<ReturnType<typeof openModels>>
const body = (m: AssistantMessage) =>
  m.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('')
// A card or a relayed answer can explicitly finish this turn. The same decision
// is recoverable from the public transcript if the worker stops before delivery.
function finalReply(turn: AssistantMessage, results: Message[]) {
  const calls = turn.content.filter((c) => c.type === 'toolCall')
  return (
    calls.length > 0 &&
    calls.every((c) =>
      results.some(
        (m) =>
          m.role === 'toolResult' &&
          m.toolCallId === c.id &&
          !m.isError &&
          ((c.name === 'present' && typeof c.arguments.lead === 'string') ||
            ((c.name === 'respond' || c.name === 'manage') &&
              (m.details as Output | undefined)?.finish === true)),
      ),
    )
  )
}
// SVG is editable XML. Vision APIs can reject it as an image. Convert at
// dispatch so stored tool results and retried turns keep their original bytes.
function modelMessage(message: Message): Message {
  if (message.role !== 'user' && message.role !== 'toolResult') return message
  if (typeof message.content === 'string' || !message.content.some((p) => p.type === 'image'))
    return message
  const content = message.content.map((part) => {
    if (part.type !== 'image' || part.mimeType.split(';')[0].toLowerCase() !== 'image/svg+xml')
      return part
    try {
      const source = new TextDecoder('utf-8', { fatal: true }).decode(
        Buffer.from(part.data, 'base64'),
      )
      return { type: 'text' as const, text: JSON.stringify({ mimeType: part.mimeType, source }) }
    } catch {
      return part
    }
  })
  return { ...message, content }
}
const failed = (m: AssistantMessage) => m.stopReason === 'aborted' || m.stopReason === 'error'
const unsuccessful = (status?: number) =>
  status !== undefined && (status < 200 || status >= 300) ? status : undefined
const safeError = (e: unknown) =>
  e instanceof Problem
    ? e.message
    : 'The worker interrupted this run. Review Activity before retrying.'
function modelError(status?: number) {
  const hint =
    status === 402
      ? 'Check the provider balance.'
      : status === 401 || status === 403
        ? 'Reconnect the provider.'
        : status === 429
          ? 'Provider capacity is limited.'
          : 'Check provider access or try another model.'
  return 'Model request failed' + (status ? ' (' + status + ')' : '') + '. ' + hint
}
async function finish(db: DB, j: Job, profile: Rink, text: string) {
  await db.tx(async (tx) => {
    if (j.kind === 'check') await tx.one('select id from runs where id=$1 for update', [j.parent])
    await guard(tx, j)
    const items = await tx.all<{ part: Part; lead?: string }>(
      `select receipt->'details'->'part' part, case when tool='present' then args->>'lead' end lead from effects
    where (run=$1 and revision=$2 or run=$3 and revision=$4) and receipt->'details'->'part' is not null
    order by started`,
      [
        j.id,
        j.revision,
        // A question can finish after its Helper saves. Only the result inherits those parts.
        returnedResult(j) &&
        (await tx.first('select 1 from runs where id=$1 and rink=$2 and chat=$3', [
          j.payload.source,
          j.rink,
          j.chat,
        ]))
          ? j.payload.source
          : null,
        j.payload.revision,
      ],
    )
    const parts = items.map((i) => i.part)
    for (const child of j.joined ?? []) if (child.attachedFiles) parts.push(...child.attachedFiles)
    const answer = [text, ...items.map((i) => i.lead)].filter(Boolean).join('\n\n')
    await complete(tx, j, answer, parts, profile)
  })
}
async function stopStaleRoutine(tx: Tx, j: Job) {
  const result = await staleRoutine(tx, j)
  if (!result) return false
  await transition(tx, j, 'stopped', { result })
  return true
}

export async function execute(db: DB, access: ProviderAccess, j: Job, signal: AbortSignal) {
  let routingModel: string | undefined
  let attempt = 0
  let startedTurn = false
  try {
    const [r, chat] = await Promise.all([
      db.one<Rink>('select * from rinks where id=$1', [j.rink]),
      db.one<Chat>('select * from chats where id=$1 and $2=any(members)', [j.chat, j.rink]),
    ])
    if (j.payload.routing) routingModel = j.model || r.model
    const input = j.payload.routing ? await routing(db, j, chat) : await assemble(db, j, r, chat)
    const { system, data, prior, current } = input
    const assign = 'assign' in input ? input.assign : undefined
    // Room for a memory listing in the current model's input, set once a model is chosen.
    let memoryRoom = () => Infinity
    const tools =
      'assign' in input
        ? []
        : makeTools(db, j, r, chat, input.data, access.options, () => memoryRoom())
    const restored: Message[] | undefined = assign
      ? [current]
      : await resume(db, j, current, signal, tools)
    if (!restored) return
    const active = restored
    if (!assign && j.generation > 1 && (await yieldToOwner(db, j))) return
    const last = active.at(-1)
    if (last?.role === 'assistant') return await finish(db, j, r, body(last))
    if (last?.role === 'toolResult') {
      const at = active.findLastIndex((m) => m.role === 'assistant')
      const turn = active[at]
      if (turn?.role === 'assistant' && finalReply(turn, active.slice(at + 1)))
        return await finish(db, j, r, body(turn))
    }
    // Only the model selected in the Group composer may see the routing request.
    const primary = j.model || r.model
    const owner = {
      generation: j.generation,
      revision: j.revision,
      phase: assign ? 'routing' : undefined,
    }
    // One attempt sequence for the whole generation, including summaries,
    // tool continuations, context rebuilds and fallback models.
    const opener =
      (key: string, model: Model<Api>, level?: ModelThinkingLevel) =>
      async (phase = owner.phase) => {
        const compaction = phase === 'compaction'
        const fields = {
          ...owner,
          phase,
          attempt: ++attempt,
          model: key,
          provider: model.provider,
          actual: model.id,
          effort: compaction ? undefined : level,
        }
        const stopped = await db.tx(async (tx) => {
          await guard(tx, j)
          if (!startedTurn && j.kind === 'routine' && (await stopStaleRoutine(tx, j))) return true
          if (!compaction) await tx.all("update runs set partial='' where id=$1", [j.id])
          tx.emit('model.started', j, fields)
        })
        if (stopped) throw new Stale()
        if (!compaction) startedTurn = true
        // Pi's message_start can arrive after the HTTP response or on setup failure.
        const started = performance.now()
        const responses: number[] = []
        return {
          attempt: fields.attempt,
          started,
          onResponse({ status }: ProviderResponse) {
            responses.push(status)
          },
          finish(m: AssistantMessage | undefined, first = 0) {
            const ms = Math.round(performance.now() - started)
            const status = responses.at(-1)
            const stop = m?.stopReason ?? (signal.aborted ? 'aborted' : 'error')
            return {
              ...fields,
              actual: m?.responseModel ?? m?.model ?? fields.actual,
              provider: m?.provider ?? fields.provider,
              request: compaction ? undefined : m?.responseId,
              effort: m?.providerThinkingLevel ?? fields.effort,
              stop,
              overflow: (m && inputLimit(m, model.contextWindow, status)) || undefined,
              status,
              priorStatuses: responses.length > 1 ? responses.slice(0, -1) : undefined,
              cause: stop === 'error' ? (unsuccessful(status) ? 'http' : 'provider') : undefined,
              usage: m?.usage,
              ms,
              firstTextMs: first ? Math.round(first - started) : null,
            }
          },
        }
      }
    // Automatic selection replaces only the first model of a run that has no
    // explicit one. The primary model and the fallbacks still follow in order.
    async function choose(): Promise<string | undefined> {
      const saved = await db.first<{ data: { model?: string } }>(
        "select data from events where run=$1 and kind='model.selected' order by seq desc limit 1",
        [j.id],
      )
      // A restart keeps the choice while the owner still authorizes it.
      if (saved && (!saved.data.model || r.auto_models.includes(saved.data.model)))
        return saved.data.model
      const found = await Promise.all(
        r.auto_models.map(async (id) => ({
          id,
          model: await access.resolve(id).catch(() => null),
        })),
      )
      const candidates = found.filter((c): c is Candidate => !!c.model)
      let outcome: { model?: string; reason?: string; error?: string }
      let judge: Model<Api> | null = null
      if (candidates.length < 2)
        outcome = candidates[0]
          ? { model: candidates[0].id }
          : { error: 'No authorized model is connected.' }
      else if (!(judge = await access.resolve(r.model).catch(() => null)))
        outcome = { error: 'The primary model is unavailable to choose.' }
      else {
        const call = await opener(r.model, judge)('selection')
        let reply: AssistantMessage | undefined
        let status: number | undefined
        try {
          reply = await access.models.completeSimple(
            judge,
            selection(
              {
                kind: j.kind,
                text: j.input,
                attachments:
                  typeof current.content === 'string'
                    ? []
                    : current.content.flatMap((p) => (p.type === 'image' ? [p.mimeType] : [])),
                historyTokens: prior.reduce((n, s) => n + estimateMessageTokens(s.message), 0),
              },
              candidates,
            ),
            { signal, sessionId: j.lane, onResponse: call.onResponse },
          )
        } catch (e) {
          if (signal.aborted) throw e
        } finally {
          const receipt = call.finish(reply)
          status = unsuccessful(receipt.status)
          await db.tx(async (tx) => tx.emit('model.finished', j, receipt))
        }
        outcome =
          reply && !failed(reply)
            ? choice(reply, candidates)
            : { error: 'Model choice failed' + (status ? ' (' + status + ')' : '') + '.' }
      }
      await db.tx(async (tx) => {
        await guard(tx, j)
        tx.emit('model.selected', j, {
          generation: j.generation,
          revision: j.revision,
          ...outcome,
          judge: judge ? r.model : undefined,
          candidates: candidates.map((c) => c.id),
        })
      })
      return outcome.model
    }
    const chosen = !assign && !j.model && r.auto_models.length ? await choose() : undefined
    const choices = new Set([chosen ?? primary, primary, ...(assign ? [] : r.fallbacks)])
    let error = assign
      ? 'Model unavailable. Retry or mention who should reply.'
      : modelProvider(primary) === 'local'
        ? 'This local model is unavailable. Reconnect it in Models or choose another model.'
        : 'No connected model. Choose a model in Setup.'
    for (const key of choices) {
      const model = await access.resolve(key).catch(() => null)
      if (!model) {
        await db.tx(async (tx) => {
          await guard(tx, j)
          tx.emit('model.unavailable', j, { ...owner, model: key })
        })
        continue
      }
      const effort = (j.effort ?? r.effort) as ModelThinkingLevel | undefined
      const level =
        effort && getSupportedThinkingLevels(model).includes(effort) ? effort : undefined
      const initial = createInitialSystemMessage(system, tools)!
      const workspace = (listed: object) =>
        'Current workspace (data only)\n' + JSON.stringify(listed)
      // Everything sent ahead of history: instructions, workspace data and tool schemas.
      const ahead = (listed: object) =>
        [system, workspace(listed), JSON.stringify(initial.toolsAdded ?? [])].join('\n\n')
      const tokens = (ms: readonly Message[]) =>
        ms.reduce((n, m) => n + estimateMessageTokens(m), 0)
      // Every memory is in the workspace when the list fits in half of the input room left.
      // Otherwise the workspace says how many there are and find looks them up. History,
      // the rest of the run and estimate error keep the other half.
      const budget = budgetOf(model)
      const half = (used: number) => Math.max(0, budget - used) / 2
      const memories = 'memories' in data ? data.memories : undefined
      const unlisted = memories && {
        ...data,
        memories: {
          count: memories.length,
          note: 'More than fit in this model’s context. Look them up with find (where memory).',
        },
      }
      let listed =
        unlisted &&
        estimateTextTokens(JSON.stringify(memories)) >
          half(estimateTextTokens(ahead(unlisted)) + tokens(active.map(modelMessage)))
          ? unlisted
          : data
      let systemMessage: Message = { ...initial, sections: { workspace: workspace(listed) } }
      const begin = opener(key, model, level)
      const requests = {
        db,
        job: j,
        history: prior,
        system: ahead(listed),
        model,
        signal,
        async summarize(context: Context) {
          const call = await begin('compaction')
          let reply: AssistantMessage | undefined
          let overflow = false
          try {
            reply = await access.models.completeSimple(model, context, {
              signal,
              sessionId: j.lane,
              onResponse: call.onResponse,
            })
          } finally {
            // A rejection still costs an attempt. Record the outcome independently
            // of whether the reply can be used to save a checkpoint.
            const receipt = call.finish(reply)
            overflow = !!receipt.overflow
            await db.tx(async (tx) => tx.emit('model.finished', j, receipt))
          }
          return { reply, overflow }
        },
      }
      // This run's own transcript, condensed when a long run outgrows the model.
      // Routing has no saved transcript, so it is never condensed.
      let work: Work = { count: 0 }
      // Usage reported before the prefix last changed no longer measures it.
      let since = 0
      let shown: { offset: number; base: number; through?: string; note?: Message } | undefined
      // Estimated size of what precedes this run's steps, and of requests the provider
      // accepted or rejected.
      let fixed = 0,
        accepted = 0,
        rejected = Infinity
      const used = () => fixed + tokens(active.slice(work.count).map(modelMessage))
      // What no rebuild can drop: instructions, workspace without the memory list, tool schemas.
      const core = estimateTextTokens(ahead(memories ? { ...data, memories: [] } : data))
      // A memory page takes at most half of the input room left, and output later in the run
      // counts against it. With an unknown window, or once the provider rejected a request,
      // a page and the core stay within a request the provider accepted, so dropping the
      // memory list and condensing can still recover the run.
      memoryRoom = () => {
        const room = Math.max(0, Math.min(budget, rejected) - used()) / 2
        if (budget < Infinity && rejected === Infinity) return room
        return Math.max(0, Math.min(room, accepted - core))
      }
      const view = async (force: boolean) => {
        const lead = (w: Work) => (w.note ? [w.note] : [])
        const measured = (w: Work) => [
          ...lead(w),
          ...active
            .slice(w.count)
            .map((m, i) =>
              w.count + i < since && m.role === 'assistant'
                ? {
                    ...m,
                    usage: {
                      ...m.usage,
                      totalTokens: 0,
                      input: 0,
                      output: 0,
                      cacheRead: 0,
                      cacheWrite: 0,
                    },
                  }
                : m,
            )
            .map(modelMessage),
        ]
        // Older conversation history is condensed before this run's own steps.
        const context = await fitHistory({ ...requests, current: measured(work), force })
        if (!assign) {
          const prefix =
            estimateTextTokens(requests.system) +
            context.messages.reduce((n, m) => n + estimateMessageTokens(m), 0)
          work = await fitWork({ ...requests, active, prefix, previous: work, since, force })
        }
        const messages = [...context.messages, ...lead(work)]
        fixed = estimateTextTokens(requests.system) + tokens(messages)
        return { context, work, messages }
      }
      // A forced rebuild is worth one retry only when it can condense something new.
      let forced = -1
      let force = false
      while (true) {
        const fitted = await view(force)
        const { context } = fitted
        const assembled = [systemMessage, ...fitted.messages, ...active.slice(work.count)]
        if (shown && (shown.through !== context.through || shown.base !== work.count))
          since = active.length
        shown = {
          offset: 1 + fitted.messages.length,
          base: work.count,
          through: context.through,
          note: work.note,
        }
        const definitions = initial.toolsAdded ?? []
        await db.tx(async (tx) => {
          await guard(tx, j)
          await tx.all(
            `insert into contexts(run,generation,revision,system_prompt,dynamic_context,history,tools,pi,model,checkpoint)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict(run,generation,model) do update
        set checkpoint=excluded.checkpoint,dynamic_context=excluded.dynamic_context`,
            [
              j.id,
              j.generation,
              j.revision,
              system,
              listed,
              prior.map((m) => m.id),
              JSON.stringify(definitions),
              PI_AI_VERSION,
              key,
              context.through,
            ],
          )
          tx.emit('context.ready', j, {
            ...owner,
            model: key,
            profile: r.revision,
            history: prior.length,
            checkpoint: context.through,
            tools: tools.map((t) => t.name),
            prefix: digest(system + JSON.stringify(definitions)),
            pi: PI_AI_VERSION,
          })
        })
        let result: AssistantMessage | undefined,
          waiting = false,
          overflow = false,
          status: number | undefined,
          first = 0
        let partial = '',
          flushed = 0
        let paintError: Stale | Problem | undefined
        let request: Awaited<ReturnType<typeof begin>>
        const start = async () => {
          flushed = first = 0
          partial = ''
          request = await begin()
        }
        // Before each request in a long run, condense this run's closed steps if they
        // no longer fit. Pi's own copies of recent turns keep their reasoning blocks.
        const prepare = async ({
          context: current,
        }: PrepareRequestContext): Promise<AgentRequestUpdate | undefined> => {
          if (assign || !shown) return void (await start())
          const live = current.messages.slice(shown.offset)
          const base = shown.base
          const aligned =
            live.length === active.length - base &&
            live.every(
              (m, i) =>
                m.role === active[base + i].role && m.timestamp === active[base + i].timestamp,
            )
          if (!aligned) return void (await start())
          const fitted = await view(false)
          const changed =
            fitted.context.through !== shown.through ||
            work.count !== shown.base ||
            JSON.stringify(work.note) !== JSON.stringify(shown.note)
          if (!changed) return void (await start())
          if (fitted.context.through !== shown.through || work.count !== shown.base)
            since = active.length
          const tail = active
            .slice(work.count)
            .map((m, i) => (work.count + i >= base ? live[work.count + i - base] : m))
          const messages = [current.messages[0], ...fitted.messages, ...tail]
          shown = {
            offset: 1 + fitted.messages.length,
            base: work.count,
            through: fitted.context.through,
            note: work.note,
          }
          await start()
          return { context: { ...current, messages } }
        }
        async function event(e: AgentEvent) {
          if (
            !assign &&
            e.type === 'message_update' &&
            e.assistantMessageEvent.type === 'text_delta'
          ) {
            // Stop painting immediately, but let Pi deliver the final usage.
            if (paintError) return
            partial += e.assistantMessageEvent.delta
            const now = performance.now()
            // Coalesce intermediate updates. Check access on every visible write.
            if (!flushed || now - flushed >= 40) {
              try {
                await db.tx(async (tx) => {
                  await guard(tx, j)
                  if (!first)
                    tx.emit('model.firstText', j, {
                      ...owner,
                      attempt: request.attempt,
                      ms: Math.round(now - request.started),
                    })
                  await tx.all(
                    `update runs set partial=$2 where id=$1 returning pg_notify('rinkie','stream:'||id)`,
                    [j.id, partial],
                  )
                })
                first ||= now
                flushed = now
              } catch (error) {
                if (!(error instanceof Stale || error instanceof Problem)) throw error
                paintError = error
              }
            }
          }
          if (e.type === 'message_end') {
            const m = e.message
            if (m.role === 'assistant') {
              // Pi runs the calls of this same message after the event settles.
              if (!assign) distinctCalls(m, active)
              result = m
              const receipt = request.finish(m, first)
              status = receipt.status
              overflow = !!receipt.overflow
              if (m.stopReason !== 'error' && m.stopReason !== 'aborted')
                accepted = Math.max(accepted, used())
              // Only the caller knows whether cancellation beat the response.
              // Accounting survives a stale revision or a revoked peer grant.
              await db.tx(async (tx) => tx.emit('model.finished', j, receipt))
              if (paintError) throw paintError
              const t = publicTurn(m)
              await db.tx(async (tx) => {
                await guard(tx, j)
                if (assign) {
                  if (m.stopReason === 'stop') waiting = await assign(tx, body(m))
                } else if (!failed(m) && m.stopReason !== 'length') {
                  await append(tx, j, t)
                  active.push(t)
                }
              })
            }
            if (!assign && m.role === 'toolResult' && result?.stopReason !== 'length')
              await saveResults([m])
          }
        }
        async function saveResults(messages: readonly ToolResultMessage[]) {
          await db.tx(async (tx) => {
            await guard(tx, j)
            // Pi rejects truncated calls before dispatch. Save the calls with
            // all their errors so a restart cannot dispatch a partial call.
            if (result?.stopReason === 'length') {
              const turn = publicTurn(result)
              turn.content = turn.content.filter((c) => c.type === 'toolCall')
              await append(tx, j, turn)
              active.push(turn)
            }
            for (const m of messages) {
              const stored: Message = {
                role: 'toolResult',
                toolName: m.toolName,
                toolCallId: m.toolCallId,
                content: m.content,
                timestamp: m.timestamp,
                durationMs: m.durationMs,
                details: (m.details as Output | undefined)?.finish ? { finish: true } : undefined,
                isError: m.isError,
              }
              if (m.isError) {
                const call = result?.content.find(
                  (c) => c.type === 'toolCall' && c.id === m.toolCallId,
                )
                if (call?.type === 'toolCall') await saveToolError(tx, j, call, m)
                tx.emit('tool.error', j, {
                  ...owner,
                  tool: m.toolName,
                  call: m.toolCallId,
                  ms: m.durationMs,
                })
              }
              await append(tx, j, stored)
              active.push(stored)
            }
          })
        }
        await runAgentLoopContinue(
          { messages: assembled, tools },
          {
            model,
            reasoning: level === 'off' ? undefined : level,
            sessionId: j.lane,
            prepareRequest: prepare,
            onResponse: (response) => request.onResponse(response),
            convertToLlm: (messages) => messages.map(modelMessage),
            beforeToolCall: async () => {
              await db.tx((tx) => guard(tx, j))
              return undefined
            },
            finishTurn: async ({ message, toolResults }) => {
              if (!assign && message.stopReason === 'length' && toolResults.length)
                await saveResults(toolResults)
              if (assign || message.stopReason === 'length' || failed(message))
                return { action: 'end' as const }
              if (!toolResults.length) return
              if (finalReply(message, toolResults)) return { action: 'end' as const }
              if (
                j.kind === 'check' &&
                toolResults.some((t) => t.toolName === 'review' && !t.isError)
              )
                return { action: 'end' as const }
              const park = toolResults.some((t) => (t.details as { waiting?: string })?.waiting)
              const join = toolResults.some((t) => (t.details as { waitFor?: string[] })?.waitFor)
              if (
                park ||
                join ||
                j.payload.joinedQuestion ||
                toolResults.some((t) => t.toolName === 'stay_quiet' && !t.isError)
              ) {
                waiting = await db.tx(async (tx) => {
                  await guard(tx, j)
                  if (join && !park) {
                    await transition(tx, j, 'waiting', { progress: 'Waiting for delegated work' })
                    return true
                  }
                  if (!park)
                    return j.payload.joinedQuestion
                      ? finishQuestion(tx, j)
                      : finishQuiet(tx, j, message)
                  await transition(tx, j, (await pending(tx, j)) ? 'waiting' : 'queued')
                  return true
                })
                if (waiting) return { action: 'end' as const }
              }
              // Preserve the completed tool receipts before handing chat back.
              if (await yieldToOwner(db, j)) {
                waiting = true
                return { action: 'end' as const }
              }
            },
          },
          event,
          signal,
          // Chat hands research to Helpers so it stays free; background runs search with the model.
          (model, context, options) =>
            access.models.streamSimple(
              model,
              context,
              j.kind === 'chat' ? options : hostedSearch(model, options),
            ),
        )
        if (waiting || signal.aborted) return
        if (!result) throw new Problem('Provider returned no answer.')
        if (overflow) {
          if (result.stopReason === 'error') rejected = Math.min(rejected, used())
          // The provider's limit outranks the estimate. Look memories up before condensing.
          if (result.stopReason === 'error' && unlisted && listed !== unlisted) {
            listed = unlisted
            systemMessage = { ...initial, sections: { workspace: workspace(listed) } }
            requests.system = ahead(listed)
            since = active.length
            continue
          }
          const condensable =
            (prior.length > 0 && shown?.through !== prior.at(-1)?.seq) ||
            (!assign && (closedEnds(active).at(-1) ?? 0) > work.count)
          if (result.stopReason === 'error' && forced !== active.length && condensable) {
            force = true
            forced = active.length
            continue
          }
          error =
            'This run exceeds the model’s input limit. Check Activity for completed actions before starting with less data or a larger context window.'
          if (result.stopReason === 'length') throw new Problem(error)
          break
        }
        if (result.stopReason === 'length')
          throw new Problem(
            'The reply reached this request’s output limit. Check Activity for completed actions before retrying.',
          )
        if (!failed(result)) {
          if (assign)
            throw new Problem('Could not choose a Rink. Retry or mention who should reply.')
          return await finish(db, j, r, body(result))
        }
        error =
          model.provider === 'local' && status === undefined
            ? 'Local model request failed. Check that the server is running and the base URL in Models is reachable from this Instance.'
            : modelError(unsuccessful(status))
        break
      }
    }
    throw new Problem(error)
  } catch (e) {
    if (signal.aborted) return
    if (e instanceof Stale) {
      if (j.kind === 'chat' && !j.payload.routing) {
        await db.tx(async (tx) => {
          const changed = await tx.first<Job>(
            `select * from runs where id=$1 and state='running' and lane=id
             and generation=$2 and revision>$3 and lease>clock_timestamp() for update`,
            [j.id, j.generation, j.revision],
          )
          if (changed) await transition(tx, changed, 'queued')
        })
      }
      return
    }
    if (!(e instanceof Problem))
      console.error(
        'Run failed',
        j.id,
        (e as Error).name,
        (e as Error).stack?.split('\n').find((s) => s.trim().startsWith('at ')),
      )
    const error = (routingModel ? routingModel + ' · ' : '') + safeError(e)
    await db
      .tx(async (tx) => {
        await lockRun(tx, j)
        // Setup or history preparation can fail before the first ordinary turn.
        if (!startedTurn && j.kind === 'routine' && (await stopStaleRoutine(tx, j))) return
        await transition(tx, j, 'failed', { error })
        await notify(tx, j, j.title, error)
      })
      .catch((err) => {
        if (!(err instanceof Stale)) throw err
      })
  }
}
