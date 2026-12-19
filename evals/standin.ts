import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'

/**
 * A scripted OpenAI-compatible chat server for checking the runner's plumbing without a model.
 * It answers every request with a fixed acknowledgement, and calls `remember` once when the
 * latest user message asks it to remember something. Its output says nothing about quality.
 */
type Message = { role: string; content?: unknown }
const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((p) => (p && typeof p === 'object' && 'text' in p ? String(p.text) : ''))
          .join('')
      : ''

function chunk(res: ServerResponse, delta: object, finish: string | null = null) {
  const body = { id: 'stand-in', object: 'chat.completion.chunk', created: 0, model: 'stand-in' }
  res.write(
    `data: ${JSON.stringify({ ...body, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
  )
}

export async function standIn() {
  let calls = 0
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
      res.writeHead(404).end()
      return
    }
    let raw = ''
    for await (const part of req) raw += part
    const input = JSON.parse(raw) as {
      messages: Message[]
      tools?: { function?: { name?: string } }[]
    }
    calls++
    const last = input.messages.at(-1)
    const user = textOf(last?.content)
    const canRemember = input.tools?.some((t) => t.function?.name === 'remember')
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    chunk(res, { role: 'assistant' })
    if (last?.role === 'user' && canRemember && /\bremember\b/i.test(user)) {
      const args = JSON.stringify({ body: 'Stand-in note: ' + user.trim().slice(0, 200) })
      chunk(res, {
        tool_calls: [
          {
            index: 0,
            id: 'call_' + calls,
            type: 'function',
            function: { name: 'remember', arguments: args },
          },
        ],
      })
      chunk(res, {}, 'tool_calls')
    } else {
      chunk(res, {
        content: 'Stand-in reply. This text comes from a scripted server, not a model.',
      })
      chunk(res, {}, 'stop')
    }
    res.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  return {
    url: `http://127.0.0.1:${port}/v1`,
    calls: () => calls,
    async close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
