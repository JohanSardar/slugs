// Local network discovery with multicast DNS (RFC 6762) and DNS-SD (RFC 6763).
// An Instance advertises only that it exists and the HTTPS address to open. The
// record carries no owner, Rink or account content, and opening the address
// still requires pairing with that Instance.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createSocket, type Socket } from 'node:dgram'
import { hostname } from 'node:os'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

export const service = '_rinkie._tcp.local'
const group = '224.0.0.251'
const PTR = 12
const TXT = 16
const SRV = 33
const ANY = 255
// RFC 6762 §10: 120 seconds for records with a host name, 75 minutes otherwise.
const HOST_TTL = 120
const OTHER_TTL = 4500

type Record = { name: string; type: number; ttl: number; data: Buffer | string | string[] | Srv }
type Srv = { port: number; target: string }

function encodeName(name: string) {
  const parts = name.split('.').filter(Boolean)
  return Buffer.concat([
    ...parts.map((p) => {
      const b = Buffer.from(p, 'utf8')
      return Buffer.concat([Buffer.from([b.length]), b])
    }),
    Buffer.from([0]),
  ])
}

function decodeName(msg: Buffer, start: number): [string, number] {
  const labels: string[] = []
  let offset = start
  let end = -1
  for (let jumps = 0; jumps < 64; jumps++) {
    const len = msg[offset]
    if (len === undefined) throw new Error('Truncated name')
    if (len === 0) {
      offset++
      break
    }
    if ((len & 0xc0) === 0xc0) {
      if (end < 0) end = offset + 2
      offset = ((len & 0x3f) << 8) | msg[offset + 1]
      continue
    }
    labels.push(msg.toString('utf8', offset + 1, offset + 1 + len))
    offset += 1 + len
  }
  return [labels.join('.'), end < 0 ? offset : end]
}

function rdata(record: Record) {
  if (record.type === PTR) return encodeName(record.data as string)
  if (record.type === TXT)
    return Buffer.concat(
      (record.data as string[]).map((s) => {
        const b = Buffer.from(s, 'utf8')
        return Buffer.concat([Buffer.from([b.length]), b])
      }),
    )
  const srv = record.data as Srv
  const head = Buffer.alloc(6)
  head.writeUInt16BE(srv.port, 4)
  return Buffer.concat([head, encodeName(srv.target)])
}

export function encode(message: {
  response: boolean
  questions?: { name: string; type: number }[]
  answers?: Record[]
}) {
  const head = Buffer.alloc(12)
  head.writeUInt16BE(message.response ? 0x8400 : 0, 2)
  head.writeUInt16BE(message.questions?.length ?? 0, 4)
  head.writeUInt16BE(message.answers?.length ?? 0, 6)
  const parts = [head]
  for (const q of message.questions ?? []) {
    const tail = Buffer.alloc(4)
    tail.writeUInt16BE(q.type, 0)
    tail.writeUInt16BE(1, 2)
    parts.push(encodeName(q.name), tail)
  }
  for (const r of message.answers ?? []) {
    const data = rdata(r)
    const tail = Buffer.alloc(10)
    tail.writeUInt16BE(r.type, 0)
    // Unique records set the cache-flush bit. The service pointer is shared.
    tail.writeUInt16BE(r.type === PTR ? 1 : 0x8001, 2)
    tail.writeUInt32BE(r.ttl, 4)
    tail.writeUInt16BE(data.length, 8)
    parts.push(encodeName(r.name), tail, data)
  }
  return Buffer.concat(parts)
}

export function decode(msg: Buffer) {
  const flags = msg.readUInt16BE(2)
  const qd = msg.readUInt16BE(4)
  const counts = msg.readUInt16BE(6) + msg.readUInt16BE(8) + msg.readUInt16BE(10)
  let offset = 12
  const questions: { name: string; type: number }[] = []
  for (let i = 0; i < qd; i++) {
    const [name, next] = decodeName(msg, offset)
    questions.push({ name, type: msg.readUInt16BE(next) })
    offset = next + 4
  }
  const answers: Record[] = []
  for (let i = 0; i < counts; i++) {
    const [name, next] = decodeName(msg, offset)
    const type = msg.readUInt16BE(next)
    const ttl = msg.readUInt32BE(next + 4)
    const len = msg.readUInt16BE(next + 8)
    const start = next + 10
    const raw = msg.subarray(start, start + len)
    let data: Record['data'] = raw
    if (type === PTR) data = decodeName(msg, start)[0]
    else if (type === SRV)
      data = { port: raw.readUInt16BE(4), target: decodeName(msg, start + 6)[0] }
    else if (type === TXT) {
      const strings: string[] = []
      for (let o = 0; o < raw.length; o += 1 + raw[o])
        strings.push(raw.toString('utf8', o + 1, o + 1 + raw[o]))
      data = strings
    }
    answers.push({ name, type, ttl, data })
    offset = start + len
  }
  return { response: (flags & 0x8000) !== 0, questions, answers }
}

function open(onMessage: (msg: Buffer) => void) {
  const socket = createSocket({ type: 'udp4', reuseAddr: true })
  socket.on('message', (msg) => {
    try {
      onMessage(msg)
    } catch {
      /* Not a message for us. */
    }
  })
  socket.on('error', () => {})
  const ready = new Promise<Socket>((resolve) =>
    socket.bind(5353, () => {
      socket.addMembership(group)
      socket.setMulticastTTL(255)
      resolve(socket)
    }),
  )
  const send = (msg: Buffer) => void ready.then((s) => s.send(msg, 5353, group)).catch(() => {})
  return { send, close: () => ready.then(() => socket.close()).catch(() => {}) }
}

/** The service name carries a short hash of the address and nothing else. */
export function instanceName(origin: string) {
  return 'Rinkie ' + createHash('sha256').update(origin).digest('hex').slice(0, 6) + '.' + service
}

function advertiseRaw(options: { origin: string; port: number; host?: string }) {
  const name = instanceName(options.origin)
  const target = options.host ?? hostname().replace(/\.local$/, '') + '.local'
  const records = (ttl: number): Record[] => [
    { name: service, type: PTR, ttl: ttl && OTHER_TTL, data: name },
    { name, type: SRV, ttl: ttl && HOST_TTL, data: { port: options.port, target } },
    { name, type: TXT, ttl: ttl && OTHER_TTL, data: ['v=1', 'origin=' + options.origin] },
  ]
  const socket = open((msg) => {
    const { response, questions } = decode(msg)
    if (response) return
    const asked = questions.some(
      (q) =>
        (q.name.toLowerCase() === service && (q.type === PTR || q.type === ANY)) ||
        (q.name.toLowerCase() === name.toLowerCase() && [SRV, TXT, ANY].includes(q.type)),
    )
    if (asked) socket.send(encode({ response: true, answers: records(1) }))
  })
  // RFC 6762 §8.3: announce at least twice, one second apart.
  socket.send(encode({ response: true, answers: records(1) }))
  const again = setTimeout(() => socket.send(encode({ response: true, answers: records(1) })), 1000)
  return {
    name,
    close() {
      clearTimeout(again)
      // A goodbye (TTL 0) lets browsers drop this Instance at once.
      socket.send(encode({ response: true, answers: records(0) }))
      return socket.close()
    },
  }
}

export type Found = { name: string; origin: string }

function browseRaw(onChange: (found: Found[]) => void) {
  const known = new Map<string, Found & { expires: number }>()
  const pending = new Map<string, number>()
  const report = () => {
    const now = Date.now()
    for (const [k, v] of known) if (v.expires <= now) known.delete(k)
    onChange([...known.values()].map(({ name, origin }) => ({ name, origin })))
  }
  const socket = open((msg) => {
    const { response, answers } = decode(msg)
    if (!response) return
    let changed = false
    for (const a of answers) {
      if (a.type === PTR && a.name.toLowerCase() === service) {
        const instance = a.data as string
        if (a.ttl === 0) changed = known.delete(instance) || changed
        else pending.set(instance, Date.now() + a.ttl * 1000)
      }
    }
    for (const a of answers) {
      if (a.type !== TXT || !pending.has(a.name)) continue
      const origin = (a.data as string[]).find((s) => s.startsWith('origin='))?.slice(7)
      try {
        const url = new URL(origin ?? '')
        // Only an HTTPS origin without a path or credentials is offered.
        if (url.protocol !== 'https:' || url.origin !== origin) continue
      } catch {
        continue
      }
      known.set(a.name, {
        name: a.name.slice(0, -service.length - 1),
        origin: origin!,
        expires: pending.get(a.name)!,
      })
      changed = true
    }
    if (changed) report()
  })
  // RFC 6762 §5.2: query at once, then at least one second apart, doubling, at most hourly.
  let delay = 1000
  let timer: NodeJS.Timeout
  const query = () => {
    socket.send(encode({ response: false, questions: [{ name: service, type: PTR }] }))
    report()
    timer = setTimeout(query, delay)
    delay = Math.min(delay * 2, 3_600_000)
  }
  query()
  return {
    close() {
      clearTimeout(timer)
      return socket.close()
    },
  }
}

// macOS keeps port 5353 and multicast for mDNSResponder and its Local Network
// privacy rules, so a Mac goes through the system's own dns-sd tool.
const darwin = process.platform === 'darwin'
const dnsSd = '/usr/bin/dns-sd'
const short = service.replace(/\.local$/, '')

function advertiseMac(options: { origin: string; port: number }) {
  const name = instanceName(options.origin)
  const child = spawn(
    dnsSd,
    [
      '-R',
      name.slice(0, -service.length - 1),
      short,
      'local.',
      String(options.port),
      'v=1',
      'origin=' + options.origin,
    ],
    { stdio: 'ignore' },
  )
  child.on('error', () => {})
  return {
    name,
    // Deregistering makes mDNSResponder send the goodbye.
    close: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode) return resolve()
        child.once('exit', () => resolve())
        child.kill()
      }),
  }
}

function browseMac(onChange: (found: Found[]) => void) {
  const seen = new Map<string, number>()
  const known = new Map<string, string>()
  const resolving = new Set<string>()
  const report = () =>
    onChange([...known].filter(([n]) => seen.get(n)).map(([n, origin]) => ({ name: n, origin })))
  function lookup(name: string) {
    if (resolving.has(name)) return
    resolving.add(name)
    const child = spawn(dnsSd, ['-L', name, short, 'local.'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let text = ''
    child.stdout.on('data', (d: Buffer) => {
      text += d
      const origin = / origin=(\S+)/.exec(text)?.[1]
      if (!origin) return
      child.kill()
      try {
        const url = new URL(origin)
        if (url.protocol !== 'https:' || url.origin !== origin) return
      } catch {
        return
      }
      known.set(name, origin)
      report()
    })
    child.on('error', () => {})
    child.once('exit', () => resolving.delete(name))
  }
  const browser = spawn(dnsSd, ['-B', short, 'local.'], { stdio: ['ignore', 'pipe', 'ignore'] })
  let buffer = ''
  browser.stdout.on('data', (d: Buffer) => {
    buffer += d
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const m = /\s(Add|Rmv)\s+\d+\s+\d+\s+\S+\s+_rinkie\._tcp\.\s+(.+)$/.exec(line)
      if (!m) continue
      const name = m[2].trim()
      // One line per network interface.
      const count = (seen.get(name) ?? 0) + (m[1] === 'Add' ? 1 : -1)
      seen.set(name, Math.max(0, count))
      if (m[1] === 'Add' && !known.has(name)) lookup(name)
      if (count <= 0) known.delete(name)
      report()
    }
  })
  browser.on('error', () => {})
  report()
  return {
    close: () =>
      new Promise<void>((resolve) => {
        if (browser.exitCode !== null || browser.signalCode) return resolve()
        browser.once('exit', () => resolve())
        browser.kill()
      }),
  }
}

/** Advertise this Instance's HTTPS address. Returns a function that withdraws it. */
export const advertise = (options: { origin: string; port: number; host?: string }) =>
  darwin ? advertiseMac(options) : advertiseRaw(options)
/** Follow Instances on this network. Calls `onChange` with the current list. */
export const browse = (onChange: (found: Found[]) => void) =>
  darwin ? browseMac(onChange) : browseRaw(onChange)

// The desktop app runs this as a child while its start window is open.
const invoked = process.argv[1]
if (invoked && import.meta.url === pathToFileURL(resolve(invoked)).href && process.send) {
  const b = browse((found) => process.send?.({ type: 'found', found }))
  process.once('disconnect', () => void b.close().then(() => process.exit(0)))
}
