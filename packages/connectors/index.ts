import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { send, ConnectorError, authenticationError } from './http.ts'

// A remote MCP server over Streamable HTTP, with the access token from its sign-in.
type Connection = {
  url: string
  token?: string
  handoff?: (send: () => void, action?: boolean) => Promise<void>
}
export type Capability = {
  name: string
  /** The server's human-readable name for the tool, when it gives one. */
  title?: string
  description: string
  inputSchema: Record<string, unknown>
  /** The input fields in the server's order. Saved as a list because stored JSON objects lose key order. */
  fields?: string[]
  /** The server's annotations.readOnlyHint. */
  readOnly: boolean
  /** The server's annotations.destructiveHint. Absent on tools saved before Slugs read it. */
  destructive?: boolean
}

// MCP Apps (io.modelcontextprotocol/ui): a tool whose visibility leaves out the
// model is only for the server's own app view, which Slugs does not show.
const uiMeta = z
  .looseObject({
    ui: z.looseObject({ visibility: z.unknown().optional() }).optional().catch(undefined),
  })
  .catch({})
function forModel(meta: unknown) {
  const visibility = uiMeta.parse(meta ?? {}).ui?.visibility
  return !Array.isArray(visibility) || visibility.includes('model')
}

async function withMcp<T>(
  connection: Connection,
  signal: AbortSignal | undefined,
  run: (client: Client) => Promise<T>,
) {
  const url = new URL(connection.url)
  const local = process.env.SLUGS_LOCAL_MCP_URLS?.split(',').some(
    (entry) => entry.trim() === url.href,
  )
  const transport = new StreamableHTTPClientTransport(url, {
    async fetch(input, init = {}) {
      if (String(input) !== url.href) throw Error('Unexpected MCP destination')
      const signals = [signal, init.signal].filter((s): s is AbortSignal => !!s)
      // The SDK also sends session setup, event streams and teardown. Only
      // tools/call hands the requested operation to the server.
      const guard = connection.handoff
      const rpc = guard && typeof init.body === 'string' ? JSON.parse(init.body) : undefined
      const resend = init.method === 'POST' && new Headers(init.headers).has('mcp-session-id')
      for (let left = resend ? 5 : 0; ; left--) {
        const response = await send(
          url,
          connection.token,
          { ...init, signal: AbortSignal.any(signals) },
          local,
          guard ? (send) => guard(send, rpc?.method === 'tools/call') : undefined,
        )
        // 404 refuses the session before running the request. Some services keep a
        // session on only one of their machines, and a fresh socket can reach it.
        if (response.status !== 404 || !left) return response
        await response.body?.cancel().catch(() => {})
      }
    },
  })
  const client = new Client({ name: 'slugs', version: '0.1.0' })
  try {
    await client.connect(transport, { signal })
    return await run(client)
  } finally {
    if (!signal?.aborted) await transport.terminateSession().catch(() => {})
    await client.close().catch(() => {})
  }
}

// Never forward raw transport errors, provider bodies on failure, or a
// credential reflected in a successful result (including schema keys).
async function guarded<T>(
  connection: Connection,
  signal: AbortSignal | undefined,
  run: () => Promise<T>,
) {
  try {
    signal?.throwIfAborted()
    const result = await run()
    const token = connection.token
    if (token && JSON.stringify(result)?.includes(JSON.stringify(token).slice(1, -1))) throw Error()
    return result
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Connector cancelled', 'AbortError')
    if (error instanceof ConnectorError) throw error
    if (error instanceof StreamableHTTPError && error.code === 401)
      throw authenticationError('The MCP server', connection.token)
    throw new ConnectorError(
      'Could not confirm the connector result. Check the endpoint, credentials and permissions. Check the outcome before repeating any change.',
      503,
      true,
    )
  }
}

export async function discover(
  connection: Connection,
  signal?: AbortSignal,
): Promise<Capability[]> {
  return guarded(connection, signal, async () => {
    return withMcp(connection, signal, async (client) => {
      if (!client.getServerCapabilities()?.tools) return []
      const tools: Capability[] = []
      const seen = new Set<string>()
      const cursors = new Set<string>()
      let cursor: string | undefined
      do {
        // Only inspect metadata. Avoid compiling server-supplied output schemas.
        const page = await client.request(
          { method: 'tools/list', params: { cursor } },
          ListToolsResultSchema,
          { signal },
        )
        for (const { name, title, description, inputSchema, _meta, annotations } of page.tools) {
          if (seen.has(name)) throw Error('Duplicate tool')
          seen.add(name)
          if (!forModel(_meta)) continue
          const label = title ?? annotations?.title
          tools.push({
            name,
            ...(label && { title: label }),
            description: description ?? '',
            inputSchema,
            fields: Object.keys(inputSchema.properties ?? {}),
            readOnly: annotations?.readOnlyHint === true,
            destructive: annotations?.destructiveHint === true,
          })
        }
        cursor = page.nextCursor
        if (cursor !== undefined) {
          if (cursors.has(cursor)) throw Error('Repeated cursor')
          cursors.add(cursor)
        }
      } while (cursor !== undefined)
      return tools
    })
  })
}

export async function invoke(
  connection: Connection,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  return guarded(connection, signal, async () => {
    return withMcp(connection, signal, async (client) => {
      const result = await client.callTool({ name, arguments: args }, undefined, { signal })
      if (result.isError)
        throw new ConnectorError(
          'MCP tool reported failure. Check the outcome before repeating any change.',
        )
      return result
    })
  })
}
