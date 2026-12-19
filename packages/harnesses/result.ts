import { z } from 'zod'
import type { Harness } from '../contracts/harnesses.ts'
import { sessionId } from './session.ts'

// Project at the receipt boundary. Never pass through a provider event, stderr or
// unrecognized output. CLI streams can contain tool arguments and private reasoning.
const text = z.object({ type: z.literal('text'), text: z.string() })
const assistant = z.object({
  role: z.literal('assistant'),
  content: z.array(z.unknown()),
})
const codexMessage = z.object({ type: z.literal('agent_message'), text: z.string() })
const record = z.record(z.string(), z.unknown())
const result = z.object({ stdout: z.string(), exitCode: z.number() })

export function harnessResult(value: unknown, cli?: string) {
  return project(value, cli).value
}

// Ozi prints its thread projection. Keep the answer to the latest request and the
// kinds of public steps. Reasoning, tool arguments and outputs stay out.
const oziProjection = z.object({
  thread: z.object({ id: z.string() }),
  runs: z.array(z.object({ id: z.string(), status: z.string() })),
  messages: z.array(
    z.object({ role: z.string(), text: z.string(), runId: z.string().nullish() }).loose(),
  ),
  turnItems: z.array(z.object({ type: z.string(), runId: z.string().nullish() }).loose()),
})
const oziSteps = new Set([
  'command_execution',
  'file_change',
  'file_search',
  'web_search',
  'dynamic_tool',
  'subagent',
])
const oziFailure = z.object({ error: z.object({ message: z.string() }) })

function projectOzi(stdout: string, exitCode: number) {
  const events: { type: string; text?: string }[] = []
  const errors: string[] = []
  let session: string | undefined
  for (const line of stdout.split('\n')) {
    if (!line.trimStart().startsWith('{')) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    const failure = oziFailure.safeParse(parsed).data
    if (failure) errors.push(failure.error.message)
    const view = oziProjection.safeParse(parsed).data
    if (!view) continue
    const request = view.messages.findLast((m) => m.role === 'user')?.runId
    const run = view.runs.find((r) => r.id === request)
    if (!run) continue
    for (const item of view.turnItems)
      if (item.runId === run.id && oziSteps.has(item.type)) events.push({ type: item.type })
    for (const m of view.messages)
      if (m.runId === run.id && m.role === 'assistant' && m.text && m.streaming !== true)
        events.push({ type: 'text', text: m.text })
    if (run.status === 'completed') session = sessionId('ozi', view.thread.id)
    else errors.push(`Ozi run ${run.status}`)
  }
  return {
    value: {
      stdout: events
        .filter((e) => e.text)
        .map((e) => e.text)
        .join('\n\n'),
      exitCode,
      events,
      ...(errors.length ? { errors } : {}),
    },
    session: exitCode === 0 ? session : undefined,
  }
}

export function project(value: unknown, cli?: string) {
  const { stdout, exitCode } = result.parse(value)
  if (cli === 'ozi') return projectOzi(stdout, exitCode)
  const openCodeV1 = cli === 'opencode' && stdout.startsWith('opencode-v1\n')
  let session: string | undefined
  let ambiguous = false
  const capture = (kind: Harness, candidate: unknown) => {
    const found = sessionId(kind, candidate)
    if (!found || (session && session !== found)) ambiguous = true
    session = found
  }
  const events: { type: string; text?: string }[] = []
  const answer = (text: string) => events.push({ type: 'text', text })
  // A final failure message from the CLI itself, such as a sign-in or quota error.
  const errors: string[] = []
  for (const line of stdout.split('\n')) {
    if (!line.trimStart().startsWith('{')) continue
    let event
    try {
      event = record.safeParse(JSON.parse(line)).data
    } catch {
      continue
    }
    if (!event) continue
    const { type } = event
    if (cli === 'pi' && type === 'session') capture(cli, event.id)
    if (cli === 'codex' && type === 'thread.started') capture(cli, event.thread_id)
    if (cli === 'claude' && type === 'result' && event.is_error === false)
      capture(cli, event.session_id)
    if (openCodeV1 && (type === 'step_start' || type === 'step_finish' || type === 'text'))
      capture(cli, event.sessionID)
    if (!cli || cli === 'pi') {
      if (type === 'message_end') {
        const message = assistant.safeParse(event.message).data
        for (const block of message?.content ?? []) {
          const part = text.safeParse(block).data
          if (part) answer(part.text)
        }
      }
      if (type === 'tool_execution_start' || type === 'tool_execution_end') events.push({ type })
    }
    if (
      (!cli || cli === 'claude') &&
      type === 'result' &&
      event.is_error === false &&
      typeof event.result === 'string'
    )
      answer(event.result)
    if (
      (!cli || cli === 'claude') &&
      type === 'result' &&
      event.is_error === true &&
      typeof event.result === 'string'
    )
      errors.push(event.result)
    if ((!cli || cli === 'codex') && (type === 'turn.failed' || type === 'error')) {
      const failure = z
        .object({ message: z.string() })
        .safeParse(type === 'error' ? event : event.error).data
      if (failure && !errors.includes(failure.message)) errors.push(failure.message)
    }
    if ((!cli || cli === 'codex') && type === 'item.completed') {
      const item = codexMessage.safeParse(event.item).data
      if (item) answer(item.text)
    }
    if (!cli || cli === 'opencode') {
      if (type === 'step_start' || type === 'step_finish') events.push({ type })
      if (type === 'text') {
        const part = text.safeParse(event.part).data
        if (part) answer(part.text)
      }
    }
  }
  return {
    value: {
      stdout: events.map((e) => e.text ?? '').join(''),
      exitCode,
      events,
      ...(errors.length ? { errors } : {}),
    },
    session: exitCode === 0 && !ambiguous ? session : undefined,
  }
}
