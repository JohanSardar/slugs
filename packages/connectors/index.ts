import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsResultSchema, type ClientCapabilities } from '@modelcontextprotocol/sdk/types.js'
import { authorizedActions } from './services.ts'
import { toolUi } from './mcp-apps.ts'
import { send, ConnectorError, authenticationError } from './http.ts'
import { catalog, execute, nativeRequest } from './native.ts'
import { googleTarget, type GoogleTarget } from './google-files.ts'
import { isDeepStrictEqual } from 'node:util'
import { discoverWebdav, invokeWebdav } from './webdav.ts'
import { ReviewRequired } from '../access/handoff.ts'

export type Connection = {
  kind: 'mcp' | 'google' | 'github' | 'slack' | 'webdav' | 'microsoft'
  url?: string
  token?: string
  services?: string[]
  scopes?: string[]
  capabilities?: Capability[]
  handoff?: (send: () => void, action?: boolean) => Promise<void>
}
export type Incoming = { name: string; bytes: Uint8Array; mime: string }
export type Transfers = {
  load(ref: { file: string; version: number }): Promise<Incoming>
  receive(file: Incoming): void
}
export type Capability = {
  services?: string[]
  name: string
  description: string
  inputSchema: Record<string, unknown>
  readOnly: boolean
  /** The ui:// view an MCP App tool renders its result in. */
  app?: string
}

export async function withMcp<T>(
  connection: Connection,
  signal: AbortSignal | undefined,
  run: (client: Client) => Promise<T>,
  capabilities?: ClientCapabilities,
) {
  const url = new URL(connection.url ?? '')
  const local = process.env.RINKIE_LOCAL_MCP_URLS?.split(',').some(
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
  const client = new Client({ name: 'rinkie', version: '0.1.0' }, { capabilities })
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
export async function guarded<T>(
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
    if (error instanceof ConnectorError || error instanceof ReviewRequired) throw error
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
    if (connection.kind === 'webdav') return discoverWebdav(connection, signal)
    if (connection.kind !== 'mcp') {
      const actions = catalog(connection.kind)
      return connection.services && connection.scopes
        ? authorizedActions(connection.kind, actions, connection.services, connection.scopes)
        : actions
    }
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
        for (const { name, description, inputSchema, _meta, annotations } of page.tools) {
          if (seen.has(name)) throw Error('Duplicate tool')
          seen.add(name)
          // MCP Apps: a tool only its app may call never reaches the model.
          const ui = toolUi(_meta)
          if (!ui.visibility.includes('model')) continue
          tools.push({
            name,
            description: description ?? '',
            inputSchema,
            readOnly: annotations?.readOnlyHint === true,
            ...(ui.resourceUri && { app: ui.resourceUri }),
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

// Keep the same credential boundary around the facts shown in review and
// the result returned by the tool. Only Google reads its own metadata.
export function reviewGoogle(
  connection: Connection,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) {
  return guarded(connection, signal, () =>
    googleTarget(name, args, nativeRequest(connection, name, signal)),
  )
}

export async function invoke(
  connection: Connection,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  files?: Transfers,
  reviewed?: GoogleTarget,
): Promise<unknown> {
  return guarded(connection, signal, async () => {
    if (connection.kind === 'webdav') return invokeWebdav(connection, name, args, signal, files)
    if (connection.kind !== 'mcp') {
      if (
        connection.capabilities &&
        !connection.capabilities.some((action) => action.name === name)
      )
        throw new ConnectorError('This action is outside the connected apps.', 403)
      const token = connection.token
      // File bytes bypass the JSON receipt. Apply the same credential boundary
      // before handing a native download to the Library.
      const transfers: Transfers | undefined =
        files && token
          ? {
              load: (ref) => files.load(ref),
              receive(file: Incoming) {
                const { bytes, name, mime } = file
                if (
                  name.includes(token) ||
                  mime.includes(token) ||
                  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(token)
                )
                  throw new ConnectorError(
                    'The provider returned the connection credential. No file was saved.',
                  )
                files.receive(file)
              },
            }
          : files
      const target =
        connection.kind === 'google'
          ? await reviewGoogle(connection, name, args, signal)
          : undefined
      if (reviewed && !isDeepStrictEqual(reviewed, target))
        throw new ConnectorError(
          'The Google destination changed. Review it again before sending.',
          409,
        )
      return execute(connection, name, args, signal, transfers, target)
    }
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
