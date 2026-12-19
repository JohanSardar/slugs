import type { App } from './models.ts'
import type { DB, Query } from '../../packages/db/index.ts'
import { publicEvents, rinkUsage, summary, trace } from '../../packages/diagnostics/index.ts'

// Read-only views of saved records for the paired Owner. Nothing is sent elsewhere.
export function diagnosticRoutes(app: App, db: DB) {
  // Keep the event cursor, tool receipts and counts at one point in time
  // even when workers are finishing several requests during the download.
  const snapshot = <T>(read: (tx: Query) => Promise<T>) =>
    db.tx(async (tx) => {
      await tx.all('set transaction isolation level repeatable read read only')
      return read(tx)
    })
  app.get('/api/diagnostics', async (c) => c.json(await publicEvents(db)))
  app.get('/api/diagnostics/summary', async (c) =>
    c.json(await snapshot((tx) => summary(tx, c.req.query('zone') || undefined))),
  )
  app.get('/api/diagnostics/usage', async (c) =>
    c.json(
      await snapshot((tx) =>
        rinkUsage(tx, c.req.query('rink') ?? '', c.req.query('zone') || undefined),
      ),
    ),
  )
  app.get('/api/diagnostics/trace', async (c) => {
    const day = new Date().toISOString().slice(0, 10)
    c.header('Content-Disposition', `attachment; filename="rinkie-trace-${day}.json"`)
    return c.json(await snapshot(trace))
  })
}
