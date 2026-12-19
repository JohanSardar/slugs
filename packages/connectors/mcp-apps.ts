import {
  ListResourcesResultSchema,
  ListToolsResultSchema,
  ReadResourceResultSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { ConnectorError } from './http.ts'
import { guarded, withMcp, type Connection } from './index.ts'

// Interactive MCP Apps, the io.modelcontextprotocol/ui extension (stable 2026-01-26):
// a tool names a ui:// HTML view, and the host renders it in a sandbox with a
// Content Security Policy built only from the origins the resource declares.
// https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx
export const UI_EXTENSION = 'io.modelcontextprotocol/ui'
export const APP_MIME = 'text/html;profile=mcp-app'
const capabilities = { extensions: { [UI_EXTENSION]: { mimeTypes: [APP_MIME] } } }

export type Visibility = 'model' | 'app'
export type ToolUi = { resourceUri?: string; visibility: Visibility[] }
const PERMISSIONS = {
  camera: 'camera',
  microphone: 'microphone',
  geolocation: 'geolocation',
  clipboardWrite: 'clipboard-write',
} as const
export type AppPermission = keyof typeof PERMISSIONS

/** Everything the host needs to render one view. Nothing here comes from the server unchecked. */
export type AppView = {
  uri: string
  name?: string
  html: string
  /** The complete policy for the view's response. */
  csp: string
  /** The iframe sandbox. Never allow-same-origin: the view gets an opaque origin. */
  sandbox: 'allow-scripts'
  domains: { connect: string[]; resource: string[]; frame: string[]; baseUri: string[] }
  /** Device permissions the view asked for. None is granted until the owner allows it. */
  permissions: AppPermission[]
  prefersBorder?: boolean
  /** Declared values Rinkie dropped, such as an entry that is not an origin. */
  warnings: string[]
}
export type AppTool = {
  name: string
  title?: string
  description: string
  resourceUri: string
  visibility: Visibility[]
}

/** Read a tool's MCP App metadata, including the deprecated flat key. */
export function toolUi(meta: unknown): ToolUi {
  const m = z
    .looseObject({
      ui: z
        .looseObject({ resourceUri: z.string().optional(), visibility: z.unknown().optional() })
        .optional()
        .catch(undefined),
      'ui/resourceUri': z.string().optional().catch(undefined),
    })
    .catch({})
    .parse(meta ?? {})
  const uri = m.ui?.resourceUri ?? m['ui/resourceUri']
  const listed = Array.isArray(m.ui?.visibility)
    ? m.ui.visibility.filter((v): v is Visibility => v === 'model' || v === 'app')
    : undefined
  return {
    resourceUri: uri && isUiUri(uri) ? uri : undefined,
    // The spec's default when visibility is omitted.
    visibility: listed ?? ['model', 'app'],
  }
}

const isUiUri = (uri: string) => {
  try {
    const u = new URL(uri)
    return u.protocol === 'ui:' && uri.length > 'ui://'.length
  } catch {
    return false
  }
}

/** An app may call a tool only on its own server, and only when the tool allows apps. */
export function appMayCall(tool: Pick<ToolUi, 'visibility'>, sameServer: boolean) {
  return sameServer && tool.visibility.includes('app')
}

// A CSP source list entry: scheme, host (optionally *.host) and port. No path,
// quotes, keywords, wildcards alone or separators that could add directives.
const hostPart = /^(\*\.)?([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/
function origin(entry: unknown) {
  if (typeof entry !== 'string') return undefined
  const m = /^(https|wss):\/\/([^/:]+)(?::(\d{1,5}))?\/?$/i.exec(entry.trim())
  if (!m) return undefined
  const host = m[2]!.toLowerCase()
  if (!hostPart.test(host) || (m[3] && Number(m[3]) > 65535)) return undefined
  // A wildcard needs at least a registrable-looking suffix, never *.com.
  if (host.startsWith('*.') && host.split('.').length < 3) return undefined
  return `${m[1]!.toLowerCase()}://${host}${m[3] ? ':' + m[3] : ''}`
}

const uiMeta = z
  .looseObject({
    ui: z
      .looseObject({
        csp: z.record(z.string(), z.unknown()).optional().catch(undefined),
        permissions: z.record(z.string(), z.unknown()).optional().catch(undefined),
        prefersBorder: z.boolean().optional().catch(undefined),
      })
      .optional()
      .catch(undefined),
  })
  .catch({})

/** Build the policy from declared origins. Undeclared domains are never allowed. */
export function viewPolicy(meta: unknown) {
  const ui = uiMeta.parse(meta ?? {}).ui
  const warnings: string[] = []
  const list = (key: string) => {
    const raw = ui?.csp?.[key]
    if (raw === undefined) return []
    if (!Array.isArray(raw)) {
      warnings.push(`csp.${key} is not a list.`)
      return []
    }
    const kept = new Set<string>()
    for (const entry of raw) {
      const o = origin(entry)
      if (o) kept.add(o)
      else warnings.push(`csp.${key}: ${JSON.stringify(entry).slice(0, 80)} is not an origin.`)
    }
    return [...kept]
  }
  const domains = {
    connect: list('connectDomains'),
    resource: list('resourceDomains'),
    frame: list('frameDomains'),
    baseUri: list('baseUriDomains'),
  }
  const src = (...base: string[]) => [...base, ...domains.resource].join(' ')
  // Without csp the spec's default applies: no network, inline code only.
  const csp = [
    "default-src 'none'",
    `script-src ${src("'self'", "'unsafe-inline'")}`,
    `style-src ${src("'self'", "'unsafe-inline'")}`,
    `img-src ${src("'self'", 'data:')}`,
    `font-src ${src("'self'")}`,
    `media-src ${src("'self'", 'data:')}`,
    `connect-src ${domains.connect.join(' ') || "'none'"}`,
    `frame-src ${domains.frame.join(' ') || "'none'"}`,
    `base-uri ${domains.baseUri.join(' ') || "'self'"}`,
    "object-src 'none'",
    "frame-ancestors 'self'",
    'sandbox allow-scripts',
  ].join('; ')
  const permissions: AppPermission[] = []
  for (const key of Object.keys(ui?.permissions ?? {}))
    if (key in PERMISSIONS) permissions.push(key as AppPermission)
    else warnings.push(`Unknown permission ${JSON.stringify(key).slice(0, 40)}.`)
  return { csp, domains, permissions, prefersBorder: ui?.prefersBorder, warnings }
}

/** The iframe allow attribute: only permissions both requested and granted by the owner. */
export function allowAttribute(requested: AppPermission[], granted: AppPermission[] = []) {
  return requested
    .filter((p) => granted.includes(p))
    .map((p) => PERMISSIONS[p])
    .join('; ')
}

/** Header for the view response. A permission is off unless the owner granted it. */
export function permissionsPolicy(granted: AppPermission[] = []) {
  return Object.entries(PERMISSIONS)
    .map(([key, feature]) =>
      granted.includes(key as AppPermission) ? `${feature}=(self)` : `${feature}=()`,
    )
    .join(', ')
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
const sameMime = (mime?: string) => mime?.replace(/\s+/g, '').toLowerCase() === APP_MIME

/** Validate one resources/read result as an MCP App view. */
export function appView(
  uri: string,
  result: z.output<typeof ReadResourceResultSchema>,
  listed?: { name?: string; _meta?: unknown },
): AppView {
  if (!isUiUri(uri)) throw new ConnectorError('MCP App views use ui:// addresses.', 400)
  const item = result.contents.find((c) => c.uri === uri) ?? result.contents[0]
  if (!item || item.uri !== uri)
    throw new ConnectorError('The server returned a different resource.', 502)
  if (!sameMime(item.mimeType))
    throw new ConnectorError(`This resource is not an MCP App view (${APP_MIME}).`, 415)
  let html: string
  try {
    html = 'text' in item ? item.text : utf8.decode(Buffer.from(item.blob, 'base64'))
  } catch {
    throw new ConnectorError('The view is not UTF-8 text.', 502)
  }
  if (!html.trim()) throw new ConnectorError('The view is empty.', 502)
  // The read result describes the content actually served, so it wins over the listing.
  const meta = item._meta?.ui !== undefined ? item._meta : listed?._meta
  const policy = viewPolicy(meta)
  return {
    uri,
    name: listed?.name,
    html,
    csp: policy.csp,
    sandbox: 'allow-scripts',
    domains: policy.domains,
    permissions: policy.permissions,
    prefersBorder: policy.prefersBorder,
    warnings: policy.warnings,
  }
}

async function pages<T>(next: (cursor?: string) => Promise<{ items: T[]; cursor?: string }>) {
  const all: T[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await next(cursor)
    all.push(...page.items)
    cursor = page.cursor
    if (cursor !== undefined) {
      if (seen.has(cursor)) throw Error('Repeated cursor')
      seen.add(cursor)
    }
  } while (cursor !== undefined)
  return all
}

/** The tools with views, and each view checked and ready to render. */
export async function discoverApps(connection: Connection, signal?: AbortSignal) {
  if (connection.kind !== 'mcp') return { tools: [], views: [] }
  return guarded(connection, signal, () =>
    withMcp(
      connection,
      signal,
      async (client) => {
        const caps = client.getServerCapabilities()
        const tools: AppTool[] = caps?.tools
          ? (
              await pages(async (cursor) => {
                const p = await client.request(
                  { method: 'tools/list', params: { cursor } },
                  ListToolsResultSchema,
                  { signal },
                )
                return { items: p.tools, cursor: p.nextCursor }
              })
            ).flatMap((t) => {
              const ui = toolUi(t._meta)
              return ui.resourceUri
                ? [
                    {
                      name: t.name,
                      title: t.title,
                      description: t.description ?? '',
                      resourceUri: ui.resourceUri,
                      visibility: ui.visibility,
                    },
                  ]
                : []
            })
          : []
        const listed = caps?.resources
          ? await pages(async (cursor) => {
              const p = await client.request(
                { method: 'resources/list', params: { cursor } },
                ListResourcesResultSchema,
                { signal },
              )
              return { items: p.resources, cursor: p.nextCursor }
            })
          : []
        const uris = new Set([
          ...tools.map((t) => t.resourceUri),
          ...listed.filter((r) => isUiUri(r.uri) && sameMime(r.mimeType)).map((r) => r.uri),
        ])
        const views: (Omit<AppView, 'html'> | { uri: string; error: string })[] = []
        for (const uri of uris) {
          try {
            const read = await client.request(
              { method: 'resources/read', params: { uri } },
              ReadResourceResultSchema,
              { signal },
            )
            const view: Partial<AppView> = appView(
              uri,
              read,
              listed.find((r) => r.uri === uri),
            )
            // Listing returns policy only. The view endpoint serves the document.
            delete view.html
            views.push(view as Omit<AppView, 'html'>)
          } catch (error) {
            if (signal?.aborted) throw error
            views.push({
              uri,
              error:
                error instanceof ConnectorError
                  ? error.message
                  : 'The server could not read this view.',
            })
          }
        }
        return { tools, views }
      },
      capabilities,
    ),
  )
}

/** Read one view for rendering. Only a ui:// resource with the MCP App type passes. */
export async function readApp(connection: Connection, uri: string, signal?: AbortSignal) {
  if (connection.kind !== 'mcp') throw new ConnectorError('Only MCP servers offer apps.', 400)
  if (!isUiUri(uri)) throw new ConnectorError('MCP App views use ui:// addresses.', 400)
  return guarded(connection, signal, () =>
    withMcp(
      connection,
      signal,
      async (client) => {
        const read = await client.request(
          { method: 'resources/read', params: { uri } },
          ReadResourceResultSchema,
          { signal },
        )
        // Policy can also be declared on the listing when the content carries none.
        const listed =
          read.contents.some((c) => c.uri === uri && c._meta?.ui !== undefined) ||
          !client.getServerCapabilities()?.resources
            ? undefined
            : (
                await pages(async (cursor) => {
                  const p = await client.request(
                    { method: 'resources/list', params: { cursor } },
                    ListResourcesResultSchema,
                    { signal },
                  )
                  return { items: p.resources, cursor: p.nextCursor }
                })
              ).find((r) => r.uri === uri)
        return appView(uri, read, listed)
      },
      capabilities,
    ),
  )
}
