// Rinkie Connect: reach an Instance through a relay when a direct connection
// fails, without the relay seeing or ending the private session.
//
// The Instance holds an Ed25519 identity. Its Connect id is the SHA-256 of the
// public key, and a client pins that key when it learns it over a direct, paired
// connection. Each client session runs an ephemeral X25519 exchange that the
// Instance signs, then AES-256-GCM records with counter nonces in each
// direction. (Electron's BoringSSL has no ChaCha20-Poly1305.) Inside the
// records, TCP streams to the Instance's own HTTPS front are multiplexed, so
// the browser's TLS session also ends at the Instance. The relay forwards
// opaque bytes between session numbers and knows no names.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { connect as tcp, type AddressInfo, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { WebSocket } from 'ws'

const label = 'rinkie-connect-v1'
export type Identity = { key: KeyObject; public: Buffer; id: string }
export type Pin = { id: string; key: string }

export const connectId = (key: Buffer) => createHash('sha256').update(key).digest('base64url')

/** The Instance identity from a 32-byte hexadecimal seed. */
export function identity(seed: string): Identity {
  const der = Buffer.concat([
    Buffer.from('302e020100300506032b657004220420', 'hex'),
    Buffer.from(seed, 'hex'),
  ])
  const key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
  const raw = Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x!, 'base64url')
  return { key, public: raw, id: connectId(raw) }
}

const okp = (crv: 'Ed25519' | 'X25519', raw: Buffer) =>
  createPublicKey({ key: { kty: 'OKP', crv, x: raw.toString('base64url') }, format: 'jwk' })

function ephemeral() {
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  return {
    privateKey,
    raw: Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url'),
  }
}

/** Only HTTPS relays, or plain WebSocket to loopback for local checks. */
export function relayUrl(base: string, path: string) {
  const url = new URL(base)
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (
    !['https:', 'wss:'].includes(url.protocol) &&
    !(loopback && ['http:', 'ws:'].includes(url.protocol))
  )
    throw new Error('Rinkie Connect needs an HTTPS relay address.')
  if (url.username || url.password || url.search || url.hash)
    throw new Error('Enter the relay address without credentials, a query or a fragment.')
  url.protocol = url.protocol === 'https:' || url.protocol === 'wss:' ? 'wss:' : 'ws:'
  url.pathname = url.pathname.replace(/\/+$/, '') + path
  return url.href
}

export const listenProof = (id: string, challenge: Buffer) =>
  Buffer.concat([Buffer.from(label + ' listen\0' + id + '\0'), challenge])

/** One direction of an encrypted session. Records must arrive in order, once. */
class Records {
  #send = 0n
  #receive = 0n
  readonly #out: Buffer
  readonly #in: Buffer
  constructor(out: Buffer, into: Buffer) {
    this.#out = out
    this.#in = into
  }
  static nonce(n: bigint) {
    const nonce = Buffer.alloc(12)
    nonce.writeBigUInt64BE(n, 4)
    return nonce
  }
  seal(plain: Buffer) {
    const cipher = createCipheriv('aes-256-gcm', this.#out, Records.nonce(this.#send++))
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])
  }
  open(box: Buffer) {
    if (box.length < 16) throw new Error('Short record')
    const decipher = createDecipheriv('aes-256-gcm', this.#in, Records.nonce(this.#receive++))
    decipher.setAuthTag(box.subarray(box.length - 16))
    return Buffer.concat([decipher.update(box.subarray(0, box.length - 16)), decipher.final()])
  }
}

function derive(shared: Buffer, transcript: Buffer) {
  const salt = createHash('sha256').update(transcript).digest()
  const okm = Buffer.from(hkdfSync('sha256', shared, salt, label + ' keys', 64))
  return { toInstance: okm.subarray(0, 32), toClient: okm.subarray(32) }
}
const transcript = (id: string, client: Buffer, instance: Buffer) =>
  Buffer.concat([Buffer.from(label + '\0' + id + '\0'), client, instance])

// Streams inside a session. Only the client opens them.
const OPEN = 1
const DATA = 2
const END = 3
function frame(type: number, stream: number, data?: Buffer) {
  const head = Buffer.alloc(5)
  head.writeUInt8(type, 0)
  head.writeUInt32BE(stream, 1)
  return data ? Buffer.concat([head, data]) : head
}
class Streams {
  readonly sockets = new Map<number, Socket>()
  #next = 0
  readonly #send: (frame: Buffer) => void
  readonly #accept?: () => Socket
  constructor(send: (frame: Buffer) => void, accept?: () => Socket) {
    this.#send = send
    this.#accept = accept
  }
  #attach(stream: number, socket: Socket) {
    this.sockets.set(stream, socket)
    let ended = false
    const end = () => {
      if (ended) return
      ended = true
      this.#send(frame(END, stream))
    }
    socket.on('data', (data: Buffer) => this.#send(frame(DATA, stream, data)))
    socket.on('end', end)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      end()
      if (this.sockets.get(stream) === socket) this.sockets.delete(stream)
    })
  }
  open(socket: Socket) {
    const stream = ++this.#next
    this.#send(frame(OPEN, stream))
    this.#attach(stream, socket)
  }
  receive(plain: Buffer) {
    const type = plain.readUInt8(0)
    const stream = plain.readUInt32BE(1)
    if (type === OPEN && this.#accept && !this.sockets.has(stream))
      this.#attach(stream, this.#accept())
    else if (type === DATA) this.sockets.get(stream)?.write(plain.subarray(5))
    else if (type === END) this.sockets.get(stream)?.end()
  }
  close() {
    for (const socket of this.sockets.values()) socket.destroy()
    this.sockets.clear()
  }
}

/**
 * The Instance side. Registers this identity with the relay and answers each
 * client session by connecting its streams to `target`, the Instance's own
 * HTTPS front. Reconnects after a drop until closed.
 */
export function listen(options: {
  relay: string
  identity: Identity
  target: { host: string; port: number }
  onStatus?: (online: boolean) => void
}) {
  const { identity: me, target } = options
  const url = relayUrl(options.relay, '/v1/listen/' + me.id)
  let closed = false
  let ws: WebSocket | undefined
  let retry: NodeJS.Timeout | undefined
  let delay = 1000
  const sessions = new Map<number, { records?: Records; streams?: Streams }>()
  function send(session: number, kind: number, payload?: Buffer) {
    if (ws?.readyState !== WebSocket.OPEN) return
    const head = Buffer.alloc(5)
    head.writeUInt32BE(session, 0)
    head.writeUInt8(kind, 4)
    ws.send(payload ? Buffer.concat([head, payload]) : head)
  }
  function end(session: number) {
    sessions.get(session)?.streams?.close()
    sessions.delete(session)
  }
  function receive(session: number, payload: Buffer) {
    const state = sessions.get(session)
    if (!state) return
    try {
      if (!state.records) {
        if (payload.length !== 33 || payload[0] !== 1) throw new Error('Bad hello')
        const client = payload.subarray(1)
        const mine = ephemeral()
        const shared = diffieHellman({
          privateKey: mine.privateKey,
          publicKey: okp('X25519', client),
        })
        const t = transcript(me.id, client, mine.raw)
        const keys = derive(shared, t)
        state.records = new Records(keys.toClient, keys.toInstance)
        state.streams = new Streams(
          (plain) => send(session, 1, state.records!.seal(plain)),
          () => tcp(target.port, target.host),
        )
        send(session, 1, Buffer.concat([Buffer.from([2]), mine.raw, sign(null, t, me.key)]))
        return
      }
      state.streams!.receive(state.records.open(payload))
    } catch {
      // A forged or replayed record ends the session. Nothing reaches the target.
      send(session, 2)
      end(session)
    }
  }
  function open() {
    if (closed) return
    const socket = new WebSocket(url, {
      followRedirects: false,
      perMessageDeflate: false,
      maxPayload: 0,
    })
    ws = socket
    let ready = false
    socket.on('message', (data: Buffer, binary) => {
      if (!binary) {
        try {
          const { challenge, ok } = JSON.parse(String(data))
          if (typeof challenge === 'string') {
            const proof = listenProof(me.id, Buffer.from(challenge, 'base64url'))
            socket.send(
              JSON.stringify({
                key: me.public.toString('base64url'),
                signature: sign(null, proof, me.key).toString('base64url'),
              }),
            )
          } else if (ok === true) {
            ready = true
            delay = 1000
            options.onStatus?.(true)
          }
        } catch {
          socket.terminate()
        }
        return
      }
      if (!ready || data.length < 5) return
      const session = data.readUInt32BE(0)
      const kind = data.readUInt8(4)
      if (kind === 0) sessions.set(session, {})
      else if (kind === 1) receive(session, data.subarray(5))
      else if (kind === 2) end(session)
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      for (const session of [...sessions.keys()]) end(session)
      if (ws === socket) ws = undefined
      if (ready) options.onStatus?.(false)
      if (closed) return
      retry = setTimeout(open, delay)
      delay = Math.min(delay * 2, 30_000)
    })
  }
  open()
  return {
    close() {
      closed = true
      clearTimeout(retry)
      ws?.close(1000)
    },
  }
}

/** Open one encrypted session to the pinned Instance through the relay. */
function session(relay: string, pin: Pin, onClose: () => void) {
  const signer = okp('Ed25519', Buffer.from(pin.key, 'base64url'))
  const ws = new WebSocket(relayUrl(relay, '/v1/connect/' + pin.id), {
    followRedirects: false,
    perMessageDeflate: false,
    maxPayload: 0,
  })
  const mine = ephemeral()
  let records: Records | undefined
  let streams: Streams | undefined
  const ready = new Promise<Streams>((resolve, reject) => {
    ws.on('open', () => ws.send(Buffer.concat([Buffer.from([1]), mine.raw])))
    ws.on('message', (data: Buffer) => {
      try {
        if (!records) {
          if (data.length !== 97 || data[0] !== 2) throw new Error('Bad reply')
          const instance = data.subarray(1, 33)
          const t = transcript(pin.id, mine.raw, instance)
          // Only the holder of the pinned key can sign this exchange.
          if (!verify(null, t, signer, data.subarray(33))) throw new Error('Wrong Instance key')
          const shared = diffieHellman({
            privateKey: mine.privateKey,
            publicKey: okp('X25519', instance),
          })
          const keys = derive(shared, t)
          records = new Records(keys.toInstance, keys.toClient)
          const r = records
          streams = new Streams((plain) => {
            if (ws.readyState === WebSocket.OPEN) ws.send(r.seal(plain))
          })
          return resolve(streams)
        }
        streams!.receive(records.open(data))
      } catch (error) {
        reject(error)
        ws.terminate()
      }
    })
    ws.on('error', reject)
    ws.on('close', () => {
      reject(new Error('The relay closed the session'))
      streams?.close()
      onClose()
    })
  })
  return { ready, close: () => ws.terminate() }
}

/**
 * The client side: a loopback HTTP CONNECT proxy that carries connections to
 * `allow` (the Instance's own host and port) through the relay. Set it as the
 * proxy for the Instance's browser session only.
 */
export async function tunnel(options: { relay: string; pin: Pin; allow: string }) {
  const key = Buffer.from(options.pin.key, 'base64url')
  if (key.length !== 32 || connectId(key) !== options.pin.id)
    throw new Error('The saved Connect key does not match its id.')
  relayUrl(options.relay, '/')
  let current: ReturnType<typeof session> | undefined
  const server: Server = createServer((_req, res) => {
    res.writeHead(405).end()
  })
  server.on('connect', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => {})
    if (req.url !== options.allow)
      return socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')
    if (!current) {
      const opened = session(options.relay, options.pin, () => {
        if (current === opened) current = undefined
      })
      current = opened
    }
    current.ready.then(
      (streams) => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head.length) socket.unshift(head)
        streams.open(socket as Socket)
      },
      () => socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n'),
    )
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    port: (server.address() as AddressInfo).port,
    close() {
      current?.close()
      server.closeAllConnections()
      server.close()
    },
  }
}
