import { once } from 'node:events'
import { appendFile } from 'node:fs/promises'
import { createServer } from 'node:http'

/**
 * The only path from a disposable Instance to the Rink's model. It forwards OpenAI-compatible chat
 * requests to a real provider, adds the key (the Instance never sees it), records every request
 * and response, and refuses any request that carries hidden eval text. Hidden text is the persona,
 * briefs, variants and rubric. It may reach the model only after the owner model has written it
 * into an owner message, or after the model itself produced it. It also flags a response that
 * states a number from a hidden variant brief that its input never contained.
 */
export type Guard = { session: string; hidden: string[]; briefs: string[]; owner: () => string[] }
export type Exchange = {
  at: string
  session: string | null
  status: number
  model: string | null
  blocked?: string[]
  // Numbers from a hidden variant brief that the response stated without being given them.
  suspect?: string[]
  fault?: boolean
  // Prompt tokens the provider reported for a request refused as over the window.
  overflow?: number
  output: string
  usage?: unknown
}

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}%.,]+/u)
    // Keep 5.62 and 44,400 whole, but not a full stop or comma at either end of a word.
    .map((w) => w.replace(/^[.,]+|[.,]+$/g, ''))
    .filter(Boolean)
// Eight words in a row: long enough that ordinary phrasing does not match by chance.
const SPAN = 8
export function spans(text: string) {
  const w = words(text)
  const out = new Set<string>()
  for (let i = 0; i + SPAN <= w.length; i++) out.add(w.slice(i, i + SPAN).join(' '))
  return out
}
export const normalized = (text: string) => words(text).join(' ')

// Numbers with at least three significant digits, such as 9,000, 3.10 or 131, by value.
// 0.30 and 2.9% are too common to tell a leak from ordinary arithmetic.
export function numbers(text: string, digits = 3) {
  const out = new Set<string>()
  // "250k" and "$1.31M" count as 250000 and 1310000 as well as the digits written.
  for (const m of text.matchAll(/(\d[\d,]*(?:\.\d+)?)([kKmM](?![a-zA-Z]))?/g)) {
    const raw = m[1].replace(/,(?=\d{3}\b)/g, '').replace(/,+$/, '')
    if (raw.includes(',')) continue
    if (raw.replace('.', '').replace(/^0+/, '').length >= digits) out.add(String(Number(raw)))
    if (m[2]) out.add(String(Math.round(Number(raw) * (/k/i.test(m[2]) ? 1e3 : 1e6))))
  }
  return out
}

// The strings inside a tool call's JSON arguments, or the arguments as written if they do not parse.
export function decoded(args: string): string {
  const strings = (v: unknown): string[] =>
    typeof v === 'string'
      ? [v]
      : Array.isArray(v)
        ? v.flatMap(strings)
        : v && typeof v === 'object'
          ? Object.values(v).flatMap(strings)
          : []
  try {
    return strings(JSON.parse(args)).join('\n')
  } catch {
    return args
  }
}

/** Hidden spans in a model input that neither the owner nor the model put there. */
export function inputLeak(input: string, hidden: Set<string>, allowed: string[]) {
  const ok = new Set(allowed.flatMap((t) => [...spans(t)]))
  return [...spans(input)].filter((s) => hidden.has(s) && !ok.has(s))
}

/** Numbers from hidden briefs in a model output that its input never contained. */
export function outputLeak(output: string, input: string, briefs: Set<string>) {
  // Every number the input carried, however short it was written there.
  const given = numbers(input, 1)
  return [...numbers(output)].filter((n) => briefs.has(n) && !given.has(n))
}

export const inputText = (messages: { content?: unknown; tool_calls?: unknown }[]) =>
  messages
    .map((m) => textOf(m.content) + (m.tool_calls ? JSON.stringify(m.tool_calls) : ''))
    .join('\n')

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((p) => (p && typeof p === 'object' && 'text' in p ? String(p.text) : ''))
          .join('\n')
      : ''

// OpenCode Go asks clients to name themselves and send a stable ID per conversation.
export function clientHeaders(url: string, session: string): Record<string, string> {
  return new URL(url).hostname === 'opencode.ai'
    ? { 'User-Agent': 'rinkie-eval/0.1', 'x-opencode-session': session }
    : {}
}

export async function modelProxy(o: {
  upstream: string
  model: string
  key?: string
  log: string
  // Answer like a provider with this input window: hold each reply and refuse it when the
  // provider reports a longer prompt. The upstream's own window is larger.
  window?: number
}) {
  let guard: Guard | undefined
  let hidden = new Set<string>()
  let briefs = new Set<string>()
  let fault: ((body: { messages: { role: string }[] }) => boolean) | undefined
  const outputs: string[] = []
  const exchanges: Exchange[] = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    const path = (req.url ?? '').replace(/^\/v1/, '')
    if (req.method !== 'POST' || !path.endsWith('/chat/completions')) {
      res.writeHead(404).end()
      return
    }
    const body = JSON.parse(raw) as {
      model: string
      stream?: boolean
      messages: { role: string; content?: unknown; tool_calls?: unknown }[]
    }
    const entry: Exchange = {
      at: new Date().toISOString(),
      session: guard?.session ?? null,
      status: 0,
      model: null,
      output: '',
    }
    const record = async () => {
      exchanges.push(entry)
      await appendFile(o.log, JSON.stringify({ ...entry, request: body }) + '\n', { mode: 0o600 })
    }
    const input = inputText(body.messages)
    if (guard) {
      const leaked = inputLeak(input, hidden, [...guard.owner(), ...outputs])
      if (leaked.length) {
        entry.status = 400
        entry.blocked = leaked.slice(0, 5)
        await record()
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            error: { message: 'Eval blinding guard: hidden text in model input.' },
          }),
        )
        return
      }
    }
    if (fault?.(body)) {
      entry.status = 503
      entry.fault = true
      await record()
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({ error: { message: 'Injected provider outage for the fallback eval.' } }),
      )
      return
    }
    const upstream = await fetch(o.upstream + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...clientHeaders(o.upstream, entry.session ?? 'rinkie-eval'),
        ...(o.key ? { Authorization: 'Bearer ' + o.key } : {}),
      },
      body: JSON.stringify({ ...body, model: o.model }),
    }).catch((e: Error) => e)
    if (upstream instanceof Error) {
      entry.status = 502
      entry.output = upstream.message
      await record()
      res.writeHead(502).end()
      return
    }
    entry.status = upstream.status
    const head = { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' }
    if (!o.window) res.writeHead(upstream.status, head)
    let text = ''
    const decoder = new TextDecoder()
    for await (const chunk of upstream.body ?? []) {
      if (!o.window) res.write(chunk)
      text += decoder.decode(chunk as Uint8Array, { stream: true })
    }
    // Keep what the model wrote: its text, then each tool call's argument strings, decoded.
    let content = ''
    const calls: string[] = []
    const take = (event: {
      model?: string
      usage?: unknown
      choices?: { delta?: Delta; message?: Delta }[]
    }) => {
      entry.model ??= event.model ?? null
      if (event.usage) entry.usage = event.usage
      for (const c of event.choices ?? []) {
        const d = c.delta ?? c.message
        if (d?.content) content += d.content
        for (const [i, t] of (d?.tool_calls ?? []).entries())
          if (t.function?.arguments)
            calls[t.index ?? i] = (calls[t.index ?? i] ?? '') + t.function.arguments
      }
    }
    type Delta = {
      content?: string | null
      tool_calls?: { index?: number; function?: { arguments?: string } }[]
    }
    const events = body.stream
      ? text.split('\n').flatMap((l) => (l.startsWith('data:') ? [l.slice(5).trim()] : []))
      : [text]
    for (const data of events) {
      if (!data || data === '[DONE]') continue
      try {
        take(JSON.parse(data))
      } catch {
        // Keep partial or non-JSON bodies only as status.
      }
    }
    entry.output = [content, ...calls.filter(Boolean).map(decoded)].join('\n')
    const prompt = (entry.usage as { prompt_tokens?: number } | undefined)?.prompt_tokens ?? 0
    if (o.window && upstream.ok && prompt > o.window) {
      entry.status = 413
      entry.overflow = prompt
      await record()
      res.writeHead(413, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message: `This model's maximum context length is ${o.window} tokens. Your request has ${prompt} input tokens.`,
            code: 'context_length_exceeded',
          },
        }),
      )
      return
    }
    if (o.window) res.writeHead(upstream.status, head).write(text)
    res.end()
    const suspect = guard ? outputLeak(entry.output, input, briefs) : []
    if (suspect.length) entry.suspect = suspect
    if (upstream.ok) outputs.push(entry.output)
    else entry.output = text.slice(0, 500)
    await record()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  return {
    url: `http://127.0.0.1:${port}/v1`,
    exchanges,
    guard(next: Guard | undefined) {
      guard = next
      hidden = new Set(next?.hidden.flatMap((t) => [...spans(t)]))
      briefs = new Set(next?.briefs.flatMap((t) => [...numbers(t)]))
    },
    fault(next: typeof fault) {
      fault = next
    },
    async close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
