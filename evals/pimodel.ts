import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  InMemoryCredentialStore,
  type Api,
  type AssistantMessage,
  type Context,
  type ImageContent,
  type JsonObject,
  type Message,
  type Model,
  type TextContent,
  type Tool,
} from '@earendil-works/pi-ai'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'

/**
 * A loopback OpenAI-compatible chat server backed by a Pi model and this machine's own Pi sign-in.
 * It lets the runner use a subscription such as openai-codex for the user model and, behind the
 * recording proxy, for the Rink. The credential stays in this process: it is read once from
 * ~/.pi/agent/auth.json, only while unexpired, never refreshed or written, and never handed to the
 * disposable Instance. Each request names its model as provider/model-id.
 */
type ChatMessage = {
  role: string
  content?: unknown
  tool_calls?: { id: string; function: { name: string; arguments: string } }[]
  tool_call_id?: string
}
type ChatRequest = {
  model: string
  stream?: boolean
  messages: ChatMessage[]
  tools?: { function: { name: string; description?: string; parameters?: object } }[]
}

const parts = (content: unknown): (TextContent | ImageContent)[] =>
  typeof content === 'string'
    ? [{ type: 'text', text: content }]
    : Array.isArray(content)
      ? content.flatMap(
          (p: {
            type?: string
            text?: string
            image_url?: { url?: string }
          }): (TextContent | ImageContent)[] => {
            if (p?.type === 'text' && p.text) return [{ type: 'text' as const, text: p.text }]
            const data = /^data:([^;]+);base64,(.*)$/s.exec(p?.image_url?.url ?? '')
            return data ? [{ type: 'image' as const, mimeType: data[1], data: data[2] }] : []
          },
        )
      : []
const text = (content: unknown) =>
  parts(content)
    .map((p) => (p.type === 'text' ? p.text : ''))
    .join('\n')

function context(body: ChatRequest, model: Model<Api>): Context {
  const names = new Map<string, string>()
  const now = Date.now()
  const system: string[] = []
  const messages: Message[] = []
  for (const m of body.messages) {
    if (m.role === 'system' || m.role === 'developer') system.push(text(m.content))
    else if (m.role === 'user')
      messages.push({ role: 'user', content: parts(m.content), timestamp: now })
    else if (m.role === 'assistant') {
      const content: AssistantMessage['content'] = []
      const said = text(m.content)
      if (said) content.push({ type: 'text', text: said })
      for (const c of m.tool_calls ?? []) {
        names.set(c.id, c.function.name)
        let args: JsonObject = {}
        try {
          args = JSON.parse(c.function.arguments || '{}') as JsonObject
        } catch {
          // Keep the call; the model sees its own malformed arguments as empty.
        }
        content.push({ type: 'toolCall', id: c.id, name: c.function.name, arguments: args })
      }
      messages.push({
        role: 'assistant',
        content,
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: content.some((c) => c.type === 'toolCall') ? 'toolUse' : 'stop',
        timestamp: now,
      })
    } else if (m.role === 'tool' && m.tool_call_id)
      messages.push({
        role: 'toolResult',
        toolCallId: m.tool_call_id,
        toolName: names.get(m.tool_call_id) ?? 'tool',
        content: parts(m.content),
        isError: false,
        timestamp: now,
      })
  }
  const tools: Tool[] | undefined = body.tools?.map((t) => ({
    name: t.function.name,
    description: t.function.description ?? '',
    parameters: t.function.parameters ?? { type: 'object', properties: {} },
  }))
  return { systemPrompt: system.join('\n\n') || undefined, messages, tools }
}

// The reply as OpenAI chat completion chunks or one completion.
function reply(message: AssistantMessage, body: ChatRequest) {
  const content = message.content.map((c) => (c.type === 'text' ? c.text : '')).join('')
  const tool_calls = message.content
    .flatMap((c, index) =>
      c.type === 'toolCall'
        ? [
            {
              index,
              id: c.id,
              type: 'function',
              function: { name: c.name, arguments: JSON.stringify(c.arguments) },
            },
          ]
        : [],
    )
    .map((c, index) => ({ ...c, index }))
  const finish =
    message.stopReason === 'toolUse'
      ? 'tool_calls'
      : message.stopReason === 'length'
        ? 'length'
        : 'stop'
  const usage = {
    prompt_tokens: message.usage.input + message.usage.cacheRead + message.usage.cacheWrite,
    completion_tokens: message.usage.output,
    total_tokens: message.usage.totalTokens,
  }
  const head = {
    id: message.responseId ?? 'pi',
    created: Math.floor(Date.now() / 1000),
    model: body.model,
  }
  if (!body.stream)
    return JSON.stringify({
      ...head,
      object: 'chat.completion',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content, ...(tool_calls.length ? { tool_calls } : {}) },
          finish_reason: finish,
        },
      ],
      usage,
    })
  const chunk = (delta: object, finish_reason: string | null = null, extra = {}) =>
    `data: ${JSON.stringify({ ...head, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }], ...extra })}\n\n`
  return (
    chunk({ role: 'assistant' }) +
    (content ? chunk({ content }) : '') +
    (tool_calls.length ? chunk({ tool_calls }) : '') +
    chunk({}, finish, { usage }) +
    'data: [DONE]\n\n'
  )
}

export async function piModels(providers: string[], reasoning: 'low' | 'medium' | 'high') {
  const credentials = new InMemoryCredentialStore()
  const file = JSON.parse(await readFile(join(homedir(), '.pi/agent/auth.json'), 'utf8')) as Record<
    string,
    { type?: string; access?: string; expires?: number; key?: string }
  >
  for (const id of new Set(providers)) {
    const entry = file[id]
    if (entry?.type === 'oauth' && entry.access && (entry.expires ?? 0) > Date.now())
      // No refresh token: Pi never rotates or rewrites the owner's sign-in from here.
      await credentials.modify(id, async () => ({
        ...entry,
        type: 'oauth' as const,
        access: entry.access!,
        expires: entry.expires!,
        refresh: '',
      }))
    else if (entry?.type === 'api_key' && entry.key && !/^!|\$[A-Za-z_{]/.test(entry.key))
      await credentials.modify(id, async () => ({ type: 'api_key', key: entry.key }))
    else throw Error(`No usable Pi credential for ${id} on this machine. Sign in with Pi first.`)
  }
  const models = builtinModels({
    credentials,
    authContext: { env: async () => undefined, fileExists: async () => false },
  })
  const resolve = (id: string) => {
    const slash = id.indexOf('/')
    const model = slash > 0 ? models.getModel(id.slice(0, slash), id.slice(slash + 1)) : undefined
    if (!model) throw Error(`Unknown Pi model ${id}`)
    return model
  }
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    if (req.method !== 'POST' || !(req.url ?? '').endsWith('/chat/completions')) {
      res.writeHead(404).end()
      return
    }
    const error = (status: number, message: string) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message } }))
    }
    let body: ChatRequest
    let model: Model<Api>
    try {
      body = JSON.parse(raw) as ChatRequest
      model = resolve(body.model)
    } catch (e) {
      return error(400, (e as Error).message)
    }
    const message = await models
      .completeSimple(model, context(body, model), { reasoning })
      .catch((e: Error) => e)
    if (message instanceof Error) return error(502, message.message)
    if (message.stopReason === 'error' || message.stopReason === 'aborted') {
      return error(502, message.errorMessage ?? 'Provider error')
    }
    res.writeHead(200, {
      'Content-Type': body.stream ? 'text/event-stream' : 'application/json',
    })
    res.end(reply(message, body))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  for (const id of new Set(providers)) await models.checkAuth(id)
  return {
    url: `http://127.0.0.1:${port}/v1`,
    resolve,
    async close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
