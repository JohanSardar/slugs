import { voiceRoutes } from './voice.ts'
import { diagnosticRoutes } from './diagnostics.ts'
import { computerRoutes } from './computers.ts'
import { capabilityRoutes } from './capabilities.ts'
import { closeRelays } from '../../packages/computers/relay.ts'
import { prepareImage } from '../../packages/computers/docker.ts'
import { Hono, type Context } from 'hono'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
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
import { feed } from './stream.ts'
import { frameRoute } from './frame.ts'
import { fileURLToPath } from 'node:url'

process.umask(0o077)
const db = database()
await migrate(db)
const app: App = new Hono()
const port = Number(process.env.SLUGS_PORT || 7465),
  hostname = process.env.SLUGS_HOST || '127.0.0.1'
const origins = new Set(['http://127.0.0.1:' + port, 'http://localhost:' + port])
if (process.env.SLUGS_ORIGIN) origins.add(new URL(process.env.SLUGS_ORIGIN).origin)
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
app.use('*', async (c, next) => {
  if (!known(c.req.header('host'), c.req.header('origin')))
    return c.json({ error: 'Unknown Instance address.' }, 403)
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; font-src 'self' data:; frame-src 'self' blob:",
  )
  if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store')
  // A packaged update can start at the previous address with new asset hashes.
  else if (c.req.path === '/' || c.req.path.endsWith('.html')) c.header('Cache-Control', 'no-cache')
  await next()
})
app.get('/health', (c) => c.json({ ok: true }))
frameRoute(app)
function session(c: Context, token: string) {
  setCookie(c, 'slugs', token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
    secure: c.req.header('origin')?.startsWith('https:'),
  })
}
app.post('/api/redeem', async (c) => {
  const { code } = z.object({ code: z.string() }).parse(await c.req.json())
  const { token, device } = await redeem(db, code)
  session(c, token)
  return c.json({ device })
})
// A device paired under the former name keeps its session: move its cookie once.
const formerCookie = 'rinkie'
app.use('/api/*', async (c, next) => {
  const bearer = c.req.header('Authorization')
  const former = !getCookie(c, 'slugs') && getCookie(c, formerCookie)
  if (former) {
    session(c, former)
    deleteCookie(c, formerCookie, { path: '/' })
  }
  const token =
    (bearer?.startsWith('Bearer ') ? bearer.slice(7) : getCookie(c, 'slugs') || former) || ''
  const device = await authenticate(db, token)
  c.set('device', device)
  c.set('token', token)
  await next()
})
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
workspaceRoutes(app, db)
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
  console.log('Slugs listening on ' + hostname + ':' + port)
  process.send?.('ready')
})
acceptLinks(db, server as import('node:http').Server, known)
void prepareImage()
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
