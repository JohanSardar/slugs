import { createServer, STATUS_CODES, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import { z } from 'zod'
import { seal, unseal } from '../../packages/access/index.ts'
import { digest, id, localKey, Problem, secret, type DB } from '../../packages/db/index.ts'
import type { LinkCancel, LinkRequest, LinkResponse } from '../../packages/machines/link.ts'
import { controlAction } from '../../packages/machines/control.ts'
import { MachineBridgeError, machineControl } from '../../packages/machines/client.ts'
import { identity, listen } from '../../packages/machines/connect.ts'
import { advertise } from '../../packages/machines/bonjour.ts'
import type { App } from './models.ts'

// Relay errors end up inside "<name> answered HTTP <status>, <message>." so they
// carry no capital or final period.
// A Mac shares a folder with this Instance by dialing out to it over the address
// the owner already uses, usually a private tailnet name. The worker reaches the
// folder through a fresh loopback relay for each connection, with the same bridge
// protocol and token as a manually linked Machine. The Mac checks the token, the
// path and the folder identity for every request.

type Reply = Omit<LinkResponse, 'type' | 'id'>
type Live = {
  ws: WebSocket
  credential: string
  relay?: Server
  pending: Map<number, (reply: Reply) => void>
  next: number
  quit: boolean
}
const live = new Map<string, Live>()
let closing = false

const changed = 'This link changed. Review the latest access in Connections and try again.'
const offer = z.strictObject({
  name: z.string().trim().min(1).max(255),
  path: z.string().min(1).max(4096),
  root: z.string().regex(/^[0-9a-f]{64}$/),
  token: z.string().regex(/^[\x21-\x7e]{16,512}$/),
  resume: z.strictObject({ id: z.string(), version: z.int() }).optional(),
})

function error(status: number, message: string): Reply {
  return {
    status,
    contentType: 'application/json',
    body: Buffer.from(JSON.stringify({ error: message })).toString('base64'),
  }
}

function close(key: string, entry: Live, code: number) {
  if (live.get(key) === entry) live.delete(key)
  for (const settle of entry.pending.values())
    settle(error(504, 'the Mac disconnected before answering, so the request may have reached it'))
  entry.pending.clear()
  // Requests already waiting still get their answer before the relay goes away.
  entry.relay?.close()
  if (entry.ws.readyState === WebSocket.OPEN || entry.ws.readyState === WebSocket.CONNECTING)
    entry.ws.close(code)
}

/** End the link on this Instance and tell the Mac why. */
export function closeLink(key: string, code: 4001 | 4002 | 4003 = 4002) {
  const entry = live.get(key)
  if (entry) close(key, entry, code)
}

/** Revoking a device stops every folder link it shared. */
export async function revokeLinks(db: DB, device: string) {
  const stopped = await db.tx(async (tx) => {
    const rows = await tx.all<{ id: string }>(
      `update machines set url='',encrypted='',link_secret=null,version=version+1,grant_versions='{}'
       where link_device=$1 and link_secret is not null returning id`,
      [device],
    )
    for (const { id: machine } of rows) tx.emit('machine.stopped', {}, { machine })
    return rows
  })
  for (const { id: machine } of stopped) closeLink(machine, 4003)
}

async function forward(entry: Live, req: IncomingMessage): Promise<Reply> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  // Mac control is the only POST. The Mac checks its own switches and asks the owner.
  const post = req.method === 'POST' && req.url === '/v1/control'
  if (req.method !== 'GET' && req.method !== 'PUT' && !post) return error(405, 'Method not allowed')
  if (entry.ws.readyState !== WebSocket.OPEN)
    return error(409, 'the Mac went offline before this request reached it')
  const request: LinkRequest = {
    type: 'request',
    id: ++entry.next,
    method: req.method as LinkRequest['method'],
    path: req.url ?? '/',
    authorization: req.headers.authorization ?? '',
    body: req.method === 'GET' ? undefined : Buffer.concat(chunks).toString('base64'),
  }
  const reply = new Promise<Reply>((resolve) => entry.pending.set(request.id, resolve))
  // A control request can wait on the owner. If the asker leaves, withdraw it.
  if (post)
    req.socket.once('close', () => {
      if (entry.pending.has(request.id) && entry.ws.readyState === WebSocket.OPEN)
        entry.ws.send(JSON.stringify({ type: 'cancel', id: request.id } satisfies LinkCancel))
    })
  entry.ws.send(JSON.stringify(request), (failure) => {
    const settle = failure && entry.pending.get(request.id)
    if (!settle) return
    entry.pending.delete(request.id)
    settle(error(409, 'the Mac went offline before this request reached it'))
  })
  return reply
}

async function attach(db: DB, key: string, credential: string, ws: WebSocket) {
  const previous = live.get(key)
  // The Mac reconnected before this Instance noticed the old path was dead.
  if (previous) close(key, previous, 1001)
  const entry: Live = { ws, credential, pending: new Map(), next: 0, quit: false }
  live.set(key, entry)
  let alive = true
  const heartbeat = setInterval(() => {
    if (!alive) return ws.terminate()
    alive = false
    ws.ping()
  }, 15_000)
  ws.on('pong', () => (alive = true))
  ws.on('error', () => {})
  ws.on('message', (data, binary) => {
    if (binary) return
    let message: LinkResponse | { type: 'quit' }
    try {
      message = JSON.parse(String(data))
    } catch {
      return
    }
    if (message?.type === 'quit') {
      entry.quit = true
      void stop(db, key, credential)
    } else if (message?.type === 'response') {
      const settle = entry.pending.get(message.id)
      entry.pending.delete(message.id)
      settle?.({ status: message.status, contentType: message.contentType, body: message.body })
    }
  })
  ws.on('close', () => {
    clearInterval(heartbeat)
    const current = live.get(key) === entry
    close(key, entry, 1000)
    if (current && !entry.quit && !closing) void offline(db, key, credential)
  })
  const relay = createServer((req, res) => {
    void forward(entry, req).then(
      ({ status, contentType, body }) => {
        res.writeHead(status, {
          'content-type': contentType ?? 'application/octet-stream',
          'cache-control': 'no-store',
        })
        res.end(Buffer.from(body, 'base64'))
      },
      () => res.destroy(),
    )
  })
  entry.relay = relay
  await new Promise<void>((resolve, reject) => {
    relay.once('error', reject)
    relay.listen(0, '127.0.0.1', resolve)
  })
  if (live.get(key) !== entry) return relay.close()
  const url = 'http://127.0.0.1:' + (relay.address() as AddressInfo).port
  const online = await db
    .tx(async (tx) => {
      const row = await tx.first(
        `update machines set url=$3 where id=$1 and link_secret=$2 returning id`,
        [key, credential, url],
      )
      if (row) tx.emit('machine.online', {}, { machine: key })
      return row
    })
    .catch(() => undefined)
  if (!online) close(key, entry, 4001)
}

async function offline(db: DB, key: string, credential: string) {
  await db
    .tx(async (tx) => {
      if (
        await tx.first(
          `update machines set url='' where id=$1 and link_secret=$2 and url<>'' returning id`,
          [key, credential],
        )
      )
        tx.emit('machine.offline', {}, { machine: key })
    })
    .catch(() => {})
}

async function stop(db: DB, key: string, credential: string) {
  await db
    .tx(async (tx) => {
      if (
        await tx.first(
          `update machines set url='',encrypted='',link_secret=null,version=version+1,grant_versions='{}'
           where id=$1 and link_secret=$2 returning id`,
          [key, credential],
        )
      )
        tx.emit('machine.stopped', {}, { machine: key })
    })
    .catch(() => {})
}

// Optional reachability the owner turns on in the Instance environment. Rinkie
// Connect needs a relay and the Instance's HTTPS address. Bonjour needs an HTTPS
// address that devices on this network can reach. Neither one grants access:
// every client still pairs with this Instance.
function reachability() {
  const origin = process.env.RINKIE_ORIGIN ? new URL(process.env.RINKIE_ORIGIN) : undefined
  const https = origin?.protocol === 'https:' ? origin : undefined
  const relay = process.env.RINKIE_CONNECT_RELAY
  const allow = https && https.hostname + ':' + (https.port || '443')
  return { https, relay, allow }
}
const stopReach: (() => unknown)[] = []

export async function remoteFolders(app: App, db: DB) {
  controlRoute(app, db)
  app.get('/api/connect', (c) => {
    const { relay, allow } = reachability()
    if (!relay || !allow) return c.json({ enabled: false })
    const me = identity(localKey('connect.key'))
    return c.json({
      enabled: true,
      relay,
      allow,
      pin: { id: me.id, key: me.public.toString('base64url') },
    })
  })
  // Relays belong to the process that opened them. Each Mac reconnects to the new one.
  await db.all(`update machines set url='' where link_secret is not null`)

  // Only an authenticated device can offer a folder, and only for itself.
  app.post('/api/machines/link', async (c) => {
    const device = c.get('device')
    const v = offer.parse(await c.req.json())
    const key = v.resume?.id ?? id()
    const credential = secret()
    const values = [
      key,
      v.name,
      seal(v.token, key),
      seal(JSON.stringify({ path: v.path, device, root: v.root }), key + ':folder'),
      digest(credential),
      device,
    ]
    let replaced = false
    await db.tx(async (tx) => {
      if (v.resume) {
        // A Mac that restarted while sharing can pick up its own link again.
        const saved = await tx.first(
          `select desktop_folder,link_secret is not null as active from machines
           where id=$1 and version=$2 and link_device=$3 and (link_secret is null or url='') for update`,
          [key, v.resume.version, device],
        )
        if (!saved) throw new Problem(changed, 409)
        let original
        try {
          original = JSON.parse(unseal(saved.desktop_folder, key + ':folder'))
        } catch {
          throw new Problem('Restore the original Instance vault key to use these saved grants.')
        }
        if (original.root !== v.root)
          throw new Problem(
            'Choose the original folder to use these grants. To share a different folder, add it separately.',
          )
        await tx.all(
          `update machines set name=$2,url='',encrypted=$3,desktop_folder=$4,link_secret=$5,
             link_device=$6,version=version+1,grant_versions='{}' where id=$1`,
          values,
        )
        replaced = saved.active
      } else {
        await tx.all(
          `insert into machines(id,name,url,encrypted,desktop_folder,link_secret,link_device)
           values($1,$2,'',$3,$4,$5,$6)`,
          values,
        )
      }
      tx.emit('machine.connected', {}, { machine: key })
    })
    if (replaced) closeLink(key, 4001)
    return c.json({ id: key, secret: credential })
  })
}

// A paired device asks the Mac behind a folder link to act. The Mac answers only
// for capabilities its owner turned on there, and only after they allow it there.
function controlRoute(app: App, db: DB) {
  app.post('/api/machines/:id/control', async (c) => {
    const key = c.req.param('id')
    const { action } = z.strictObject({ action: controlAction }).parse(await c.req.json())
    const row = await db.first<{ url: string; encrypted: string; name: string; device: string }>(
      `select m.url,m.encrypted,d.name as device from machines m, devices d
       where m.id=$1 and m.link_secret is not null and d.id=$2`,
      [key, c.get('device')],
    )
    if (!row)
      throw new Problem('Only a Mac sharing a folder from the Rinkie app can be controlled.', 404)
    if (!row.url) throw new Problem('The Mac is offline. Nothing was sent.', 409)
    try {
      const result = await machineControl(
        { url: row.url, token: unseal(row.encrypted, key) },
        action,
        { from: 'Your device “' + row.device + '”', signal: c.req.raw.signal },
      )
      return c.json(result)
    } catch (failure) {
      if (failure instanceof MachineBridgeError)
        throw new Problem(
          'The Mac answered: ' + failure.message + '.',
          failure.status === 403 ? 403 : 409,
        )
      throw failure
    }
  })
}

export function acceptLinks(
  db: DB,
  server: Server,
  known: (host?: string, origin?: string) => boolean,
) {
  const { https, relay } = reachability()
  if (relay) {
    if (!https) throw new Error('Rinkie Connect needs an HTTPS RINKIE_ORIGIN.')
    // The relay carries the browser's own TLS to this Instance's HTTPS front.
    const [host, port] = (
      process.env.RINKIE_CONNECT_TARGET || '127.0.0.1:' + (https.port || '443')
    ).split(/:(?=\d+$)/)
    const agent = listen({
      relay,
      identity: identity(localKey('connect.key')),
      target: { host, port: Number(port) },
    })
    stopReach.push(agent.close)
  }
  if (process.env.RINKIE_BONJOUR === '1') {
    if (!https)
      throw new Error(
        'Bonjour needs an HTTPS RINKIE_ORIGIN that devices on this network can reach.',
      )
    const ad = advertise({ origin: https.origin, port: Number(https.port || 443) })
    stopReach.push(ad.close)
  }
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 0, perMessageDeflate: false })
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => {})
    const refuse = (status: number) =>
      socket.end(
        `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      )
    const match = /^\/api\/machines\/([\w-]{1,64})\/link$/.exec(req.url ?? '')
    if (!match) return refuse(404)
    if (!known(req.headers.host, req.headers.origin)) return refuse(403)
    const auth = req.headers.authorization
    const credential = digest(auth?.startsWith('Bearer ') ? auth.slice(7) : '')
    const key = match[1]
    void db
      .first(
        `select m.id from machines m join devices d on d.id=m.link_device and d.revoked is null
         where m.id=$1 and m.link_secret=$2`,
        [key, credential],
      )
      .then(
        (row) => {
          if (!row || closing) return refuse(401)
          sockets.handleUpgrade(req, socket, head, (ws) => void attach(db, key, credential, ws))
        },
        () => refuse(503),
      )
  })
}

export async function closeLinks(db: DB) {
  closing = true
  for (const stop of stopReach.splice(0)) stop()
  // 1012 tells each Mac that the Instance is restarting, so it reconnects.
  for (const [key, entry] of live) close(key, entry, 1012)
  await db.all(`update machines set url='' where link_secret is not null`).catch(() => {})
}
