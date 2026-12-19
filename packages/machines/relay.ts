// The Rinkie Connect relay. It pairs client sessions with the Instance that
// proved it holds the key behind a Connect id, and forwards opaque records.
// It keeps no directory, accounts or names, and it cannot read or end the
// private session: that is encrypted between the client and the Instance.
//
// Run it behind your own HTTPS proxy:
//   RINKIE_RELAY_PORT=7466 node packages/machines/relay.ts
import { randomBytes, createPublicKey, verify } from 'node:crypto'
import { createServer, STATUS_CODES, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'
import { connectId, listenProof } from './connect.ts'

type Listener = { ws: WebSocket; sessions: Map<number, WebSocket>; next: number }

/** Accept relay upgrades on `server`. Returns a function that closes every socket. */
export function relay(server: Server, observe?: (bytes: Buffer) => void) {
  const listeners = new Map<string, Listener>()
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 0, perMessageDeflate: false })
  const head = (session: number, kind: number) => {
    const b = Buffer.alloc(5)
    b.writeUInt32BE(session, 0)
    b.writeUInt8(kind, 4)
    return b
  }
  function listening(id: string, ws: WebSocket) {
    const challenge = randomBytes(32)
    let entry: Listener | undefined
    ws.send(JSON.stringify({ challenge: challenge.toString('base64url') }))
    ws.on('message', (data: Buffer, binary) => {
      if (!entry) {
        try {
          if (binary) throw new Error()
          const { key, signature } = JSON.parse(String(data))
          const raw = Buffer.from(key, 'base64url')
          const publicKey = createPublicKey({
            key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') },
            format: 'jwk',
          })
          // Only the key holder can listen for its id.
          if (
            raw.length !== 32 ||
            connectId(raw) !== id ||
            !verify(
              null,
              listenProof(id, challenge),
              publicKey,
              Buffer.from(signature, 'base64url'),
            )
          )
            throw new Error()
        } catch {
          return ws.close(4401)
        }
        // A restarted Instance replaces its earlier registration.
        listeners.get(id)?.ws.close(4409)
        entry = { ws, sessions: new Map(), next: 0 }
        listeners.set(id, entry)
        ws.send(JSON.stringify({ ok: true }))
        return
      }
      if (!binary || data.length < 5) return
      observe?.(data)
      const client = entry.sessions.get(data.readUInt32BE(0))
      if (!client) return
      if (data.readUInt8(4) === 2) client.close(1000)
      else if (client.readyState === WebSocket.OPEN) client.send(data.subarray(5))
    })
    ws.on('error', () => {})
    ws.on('close', () => {
      if (!entry) return
      for (const client of entry.sessions.values()) client.close(1001)
      if (listeners.get(id) === entry) listeners.delete(id)
    })
  }
  function connecting(id: string, ws: WebSocket) {
    const entry = listeners.get(id)
    if (!entry || entry.ws.readyState !== WebSocket.OPEN) return ws.close(4404)
    const session = ++entry.next
    entry.sessions.set(session, ws)
    entry.ws.send(head(session, 0))
    ws.on('message', (data: Buffer) => {
      observe?.(data)
      if (entry.ws.readyState === WebSocket.OPEN)
        entry.ws.send(Buffer.concat([head(session, 1), data]))
    })
    ws.on('error', () => {})
    ws.on('close', () => {
      entry.sessions.delete(session)
      if (entry.ws.readyState === WebSocket.OPEN) entry.ws.send(head(session, 2))
    })
  }
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, rest: Buffer) => {
    socket.on('error', () => {})
    const match = /^\/v1\/(listen|connect)\/([\w-]{43})$/.exec(req.url ?? '')
    if (!match) {
      return socket.end(
        `HTTP/1.1 404 ${STATUS_CODES[404]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      )
    }
    sockets.handleUpgrade(req, socket, rest, (ws) =>
      match[1] === 'listen' ? listening(match[2], ws) : connecting(match[2], ws),
    )
  })
  return () => {
    for (const ws of sockets.clients) ws.terminate()
  }
}

const invoked = process.argv[1]
if (invoked && import.meta.url === pathToFileURL(resolve(invoked)).href) {
  const server = createServer((_req, res) => res.writeHead(404).end())
  relay(server)
  server.listen(
    Number(process.env.RINKIE_RELAY_PORT || 7466),
    process.env.RINKIE_RELAY_HOST || '127.0.0.1',
    () =>
      console.log(
        'Rinkie Connect relay listening on port ' + (server.address() as AddressInfo).port,
      ),
  )
}
