import { voiceRoutes } from './voice.ts'
import { diagnosticRoutes } from './diagnostics.ts'
import { backupRoutes } from './backups.ts'
import { computerRoutes } from './computers.ts'
import { capabilityHooks, capabilityRoutes } from './capabilities.ts'
import { closeRelays } from '../../packages/computers/relay.ts'
import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import { database, home, migrate, Problem } from '../../packages/db/index.ts'
import { authenticate, pair, redeem, revoke } from '../../packages/access/index.ts'
import { openModels } from '../../packages/models/index.ts'
import { modelRoutes, type App } from './models.ts'
import { libraryRoutes } from './files.ts'
import { accountRoutes } from './account.ts'
import { authorizationRoutes } from './authorization.ts'
import { closeFolders, desktopFolders } from './folders.ts'
import { acceptLinks, closeLinks, remoteFolders, revokeLinks } from './links.ts'
import { workspaceRoutes } from './workspace.ts'
import { inviteRedemption, memberGuard, workspaceAdmin } from './people.ts'
import { extensionRoutes } from './extensions.ts'
import { accountRoutes as rinkieAccountRoutes, accountSignIn } from './rinkie-account.ts'
import { instanceAccount } from '../../packages/access/account.ts'
import { feed } from './stream.ts'
import { frameRoute } from './frame.ts'
import { fileURLToPath } from 'node:url'

process.umask(0o077)
const db = database()
await migrate(db)
const app: App = new Hono()
const port = Number(process.env.RINKIE_PORT || 7465),
  hostname = process.env.RINKIE_HOST || '127.0.0.1'
const origins = new Set(['http://127.0.0.1:' + port, 'http://localhost:' + port])
if (process.env.RINKIE_ORIGIN) origins.add(new URL(process.env.RINKIE_ORIGIN).origin)
const bus = feed(db)
const access = await openModels(home)
app.onError((error, c) => {
  if (error instanceof Problem) {
    c.status(error.status as 400)
    return c.json({ error: error.message })
  }
  if (error instanceof z.ZodError || error instanceof SyntaxError)
    return c.json(
      {
        error: 'Check the submitted fields.',
        fields: error instanceof z.ZodError ? error.issues.map((i) => i.path.join('.')) : [],
      },
      400,
    )
  if (c.req.raw.signal.aborted) return new Response(null, { status: 499 })
  console.error(
    'API error',
    c.req.method,
    error.name,
    (error as { code?: string }).code,
    error.stack?.split('\n').find((s) => s.trim().startsWith('at ')),
  )
  return c.json({ error: 'The Instance could not finish this request. Check Activity.' }, 500)
})
const known = (host?: string, origin?: string) =>
  !!host && [...origins].some((o) => new URL(o).host === host) && (!origin || origins.has(origin))
const addressOf = (host?: string) => [...origins].find((o) => new URL(o).host === host)!
// The optional Rinkie account service is the only other origin a page may call.
const accountService = instanceAccount()?.url
app.use('*', async (c, next) => {
  if (!known(c.req.header('host'), c.req.header('origin')))
    return c.json({ error: 'Unknown Instance address.' }, 403)
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self'" +
      (accountService ? ' ' + accountService : '') +
      "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; font-src 'self' data:; frame-src 'self' blob:",
  )
  if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store')
  // A packaged update can start at the previous address with new asset hashes.
  else if (c.req.path === '/' || c.req.path.endsWith('.html')) c.header('Cache-Control', 'no-cache')
  await next()
})
app.get('/health', (c) => c.json({ ok: true }))
frameRoute(app)
inviteRedemption(app, db)
app.post('/api/redeem', async (c) => {
  const { code } = z.object({ code: z.string() }).parse(await c.req.json())
  const { token, device } = await redeem(db, code)
  setCookie(c, 'rinkie', token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
    secure: c.req.header('origin')?.startsWith('https:'),
  })
  return c.json({ device })
})
accountSignIn(app, db, addressOf)
// Provider webhooks check their own signatures and carry no device session.
capabilityHooks(app, db)
app.use('/api/*', async (c, next) => {
  const bearer = c.req.header('Authorization')
  const token = (bearer?.startsWith('Bearer ') ? bearer.slice(7) : getCookie(c, 'rinkie')) ?? ''
  const device = await authenticate(db, token)
  c.set('device', device)
  c.set('token', token)
  await next()
})
memberGuard(app, db)
workspaceAdmin(app, db)
app.post('/api/devices', async (c) => {
  const { name } = z.object({ name: z.string().trim().min(1) }).parse(await c.req.json())
  return c.json({ code: await pair(db, name) })
})
app.delete('/api/devices/:id', async (c) => {
  await revoke(db, c.req.param('id'))
  await revokeLinks(db, c.req.param('id'))
  await db.tx(async (tx) => {
    await tx.all('update computers set control=null where control=$1', [c.req.param('id')])
    tx.emit('device.revoked')
  })
  return c.json({ ok: true })
})
app.get('/api/events', (c) => bus.open(c, c.get('token')))
voiceRoutes(app)
diagnosticRoutes(app, db)
backupRoutes(app)
workspaceRoutes(app, db)
extensionRoutes(app, db)
rinkieAccountRoutes(app, db, addressOf)
computerRoutes(app, db)
capabilityRoutes(app, db)
await libraryRoutes(app, db)
authorizationRoutes(app, db, addressOf)
accountRoutes(app, db)
desktopFolders(app, db)
await remoteFolders(app, db)
modelRoutes(app, access, db)
app.use('*', serveStatic({ root: fileURLToPath(new URL('../web/dist/', import.meta.url)) }))
const server = serve({ fetch: app.fetch, port, hostname }, () => {
  console.log('Rinkie listening on ' + hostname + ':' + port)
  process.send?.('ready')
})
acceptLinks(db, server as import('node:http').Server, known)
let closing = false
async function stop() {
  if (closing) return
  closing = true
  server.close()
  closeRelays()
  if ('closeAllConnections' in server) server.closeAllConnections()
  await closeFolders(db)
  await closeLinks(db)
  await bus.close()
  await db.close()
  if (process.connected) process.disconnect()
}
process.once('SIGTERM', stop).once('SIGINT', stop).once('disconnect', stop)
