import { z } from 'zod'
import type { App } from './models.ts'
import { digest, Problem, type DB } from '../../packages/db/index.ts'
import { ConnectorError } from '../../packages/connectors/http.ts'
import { discoverApps, permissionsPolicy, readApp } from '../../packages/connectors/mcp-apps.ts'
import {
  connectorFailure,
  credential,
  type LinkedAccount,
} from '../../packages/tools/connections.ts'
import {
  addMarketplace,
  listMarketplaces,
  marketplaceSource,
  refreshMarketplace,
  removeMarketplace,
  type Marketplace,
} from '../../packages/extensions/marketplaces.ts'
import {
  apply,
  download,
  ExtensionError,
  inspectArchive,
  list,
  preview,
  type Details,
  type Listing,
  type Plan,
} from '../../packages/extensions/index.ts'

export type PluginFile = { file: string; state: 'installed' | 'edited' | 'missing' }
export type InstalledPlugin = {
  rink: string
  id: string
  name: string
  version: string
  source: string
  installed: string
  details: Partial<Details>
  files: PluginFile[]
}
export type PluginReview =
  | { listing: Listing }
  | {
      mode: 'install' | 'update'
      applied: boolean
      plan: Plan
      plugin: Details & { id: string; name: string; version: string; source: string }
    }

const problem = async <T>(work: () => Promise<T>) => {
  try {
    return await work()
  } catch (e) {
    if (e instanceof ExtensionError) throw new Problem(e.message)
    throw e
  }
}

export type SavedMarketplace = Omit<Marketplace, 'added' | 'refreshed'> & {
  source: string
  added: string
  refreshed: string
}
const saved = (m: Marketplace): SavedMarketplace => ({
  ...m,
  source: marketplaceSource(m),
  added: new Date(m.added).toISOString(),
  refreshed: new Date(m.refreshed).toISOString(),
})

// The owner installs, reviews and removes extensions and Grok plugins on one Rink at a time.
export function extensionRoutes(app: App, db: DB) {
  // Saved marketplaces. Saving, browsing or refreshing installs nothing and grants no access.
  // Registered before /api/extensions/:rink/:id so DELETE reaches the right route.
  app.get('/api/extensions/marketplaces', async (c) =>
    c.json((await listMarketplaces(db)).map(saved)),
  )
  app.post('/api/extensions/marketplaces', async (c) => {
    const { source } = z.object({ source: z.string().min(1) }).parse(await c.req.json())
    return c.json(saved(await problem(() => addMarketplace(db, source, c.req.raw.signal))))
  })
  app.post('/api/extensions/marketplaces/:id/refresh', async (c) => {
    const r = await problem(() => refreshMarketplace(db, c.req.param('id'), c.req.raw.signal))
    return c.json({ ...r, marketplace: saved(r.marketplace) })
  })
  app.delete('/api/extensions/marketplaces/:id', async (c) => {
    await problem(() => removeMarketplace(db, c.req.param('id')))
    return c.json({ ok: true })
  })

  // Interactive MCP Apps on a connected MCP server: list its views, then serve one
  // under a policy built from its declared origins, in an opaque-origin sandbox.
  const mcpAccount = async (key: string, signal: AbortSignal) => {
    const a = await db.first<LinkedAccount>('select * from connections where id=$1', [key])
    if (!a) throw new Problem('Connection not found.', 404)
    if (a.kind !== 'mcp' || !a.url) throw new Problem('Only MCP servers offer apps.')
    return { kind: 'mcp' as const, url: a.url, token: await credential(db, a, signal) }
  }
  const failure = (error: unknown): never => {
    if (error instanceof ConnectorError && error.status < 500)
      throw new Problem(error.message, error.status)
    return connectorFailure(error)
  }
  app.get('/api/connections/:id/apps', async (c) => {
    const signal = c.req.raw.signal
    const connection = await mcpAccount(c.req.param('id'), signal)
    return c.json(await discoverApps(connection, signal).catch(failure))
  })
  app.get('/api/connections/:id/apps/view', async (c) => {
    const signal = c.req.raw.signal
    const uri = z.string().min(1).parse(c.req.query('uri'))
    const connection = await mcpAccount(c.req.param('id'), signal)
    const view = await readApp(connection, uri, signal).catch(failure)
    return c.body(view.html, 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': view.csp,
      // No device permission has an owner grant yet.
      'Permissions-Policy': permissionsPolicy(),
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    })
  })
  app.get('/api/extensions', async (c) => {
    const minds = new Map(
      (await db.all<{ id: string; mind: Record<string, string> }>('select id,mind from rinks')).map(
        (r) => [r.id, r.mind],
      ),
    )
    const rows = await list(db)
    return c.json(
      rows.map((row): InstalledPlugin => ({
        ...row,
        installed: new Date(row.installed).toISOString(),
        files: Object.entries(row.files).map(([file, hash]) => {
          const body = minds.get(row.rink)?.[file]
          const state =
            body === undefined ? 'missing' : digest(body) === hash ? 'installed' : 'edited'
          return { file, state }
        }),
      })),
    )
  })
  // Review a source without changing anything, or install it with apply=1. A ZIP
  // can arrive as the body; otherwise source names a pinned GitHub commit.
  app.post('/api/extensions', async (c) => {
    const q = z
      .object({
        rink: z.string().min(1),
        source: z.string().optional(),
        name: z.string().optional(),
        folder: z.string().optional(),
        apply: z.literal('1').optional(),
      })
      .parse(c.req.query())
    const body = new Uint8Array(await c.req.arrayBuffer())
    const review = await problem(async (): Promise<PluginReview> => {
      let found
      if (body.length) {
        found = inspectArchive(body, q.name?.trim() || 'Uploaded archive', q.folder)
      } else {
        if (!q.source) throw new ExtensionError('Choose a ZIP archive or enter a GitHub source.')
        const { bytes, folder } = await download(q.source.trim())
        found = inspectArchive(bytes, q.source.trim(), q.folder ?? folder)
      }
      if ('plugins' in found) return { listing: found }
      const { manifest: m } = found
      const exists = await db.first('select 1 from extensions where rink=$1 and id=$2', [
        q.rink,
        m.id,
      ])
      const mode = exists ? 'update' : 'install'
      const plan = await (q.apply ? apply : preview)(db, mode, q.rink, m.id, found)
      return {
        mode,
        applied: !!q.apply,
        plan,
        plugin: {
          ...found.details,
          id: m.id,
          name: m.name,
          version: m.version,
          source: found.source,
        },
      }
    })
    return c.json(review)
  })
  app.delete('/api/extensions/:rink/:id', async (c) => {
    const { rink, id } = c.req.param()
    const run = c.req.query('preview') ? preview : apply
    return c.json(await problem(() => run(db, 'remove', rink, id)))
  })
}
