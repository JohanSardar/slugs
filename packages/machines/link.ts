// The Mac side of a folder shared with a remote Instance. The desktop app runs
// this as a child process for one link and talks to it over IPC only. The Mac
// opens no port: it dials out to the Instance address the owner already uses
// and answers bridge requests in process, with the same path checks as the
// loopback bridge and the bridge token it issued.
import { randomBytes } from 'node:crypto'
import { basename } from 'node:path'
import { WebSocket } from 'ws'
import { capabilities, type Approval, type Capability } from './control.ts'
import { folderIdentity, resolveRootFolder } from './path.ts'
import { bridgeHandler } from './server.ts'

export type LinkRequest = {
  type: 'request'
  id: number
  method: 'GET' | 'PUT' | 'POST'
  path: string
  authorization: string
  body?: string
}
export type LinkCancel = { type: 'cancel'; id: number }
export type LinkResponse = {
  type: 'response'
  id: number
  status: number
  contentType?: string
  body: string
}
/** Close codes the Instance uses when the link itself has ended. */
export const ended = {
  4001: 'stopped',
  4002: 'removed',
  4003: 'revoked',
} as const
/** Close code the Mac sends when the owner quits Rinkie. */
export const quitCode = 4100

type Parent =
  | { type: 'select'; folder: string }
  | { type: 'connect'; origin: string; id: string; secret: string }
  | { type: 'quit' }
  | { type: 'control'; enabled: Capability[] }
  | { type: 'approval'; id: number; allowed: boolean }

/** Asks the desktop app to show the owner one control request. */
export type ApprovalAsk = { type: 'approve'; id: number } & Approval

// Mac control starts off for every link. Only the desktop app, on the owner's
// choice in its menu, turns a capability on. The Instance cannot.
let enabled = new Set<Capability>()
const approvals = new Map<number, (allowed: boolean) => void>()
let asked = 0

function approve(approval: Approval, signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    if (signal.aborted || !process.connected) return resolve(false)
    const id = ++asked
    const settle = (allowed: boolean) => {
      approvals.delete(id)
      signal.removeEventListener('abort', cancel)
      resolve(allowed)
    }
    const cancel = () => {
      tell({ type: 'approval-cancel', id })
      settle(false)
    }
    approvals.set(id, settle)
    signal.addEventListener('abort', cancel, { once: true })
    tell({ type: 'approve', id, ...approval } satisfies ApprovalAsk)
  })
}

let handle: ((request: Request) => Promise<Response>) | undefined
let socket: WebSocket | undefined
let retry: NodeJS.Timeout | undefined
let quitting = false
let finished = false

function tell(message: object) {
  if (process.connected) process.send?.(message)
}

function finish(reason: string) {
  if (finished) return
  finished = true
  tell({ type: 'ended', reason })
  clearTimeout(retry)
  socket?.terminate()
  if (process.connected) process.disconnect()
}

/** Only HTTPS, or plain HTTP to this Mac's own loopback address. */
export function linkUrl(origin: string, id: string) {
  const url = new URL(origin)
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    throw new Error('Remote folders need an HTTPS Instance address.')
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = '/api/machines/' + encodeURIComponent(id) + '/link'
  url.search = url.hash = ''
  return url.href
}

async function answer(request: LinkRequest, signal: AbortSignal): Promise<LinkResponse> {
  try {
    if (!handle) throw new Error()
    const response = await handle(
      new Request('http://bridge' + request.path, {
        method: request.method,
        signal,
        headers: {
          authorization: request.authorization,
          ...(request.method === 'POST' ? { 'content-type': 'application/json' } : {}),
        },
        body: request.body === undefined ? undefined : Buffer.from(request.body, 'base64'),
      }),
    )
    return {
      type: 'response',
      id: request.id,
      status: response.status,
      contentType: response.headers.get('content-type') ?? undefined,
      body: Buffer.from(await response.arrayBuffer()).toString('base64'),
    }
  } catch {
    const body = Buffer.from(JSON.stringify({ error: 'Internal error' })).toString('base64')
    return { type: 'response', id: request.id, status: 500, body }
  }
}

function connect(origin: string, id: string, secret: string) {
  const target = linkUrl(origin, id)
  let delay = 1000
  let silence: NodeJS.Timeout | undefined
  const open = () => {
    if (quitting || finished) return
    const ws = new WebSocket(target, {
      headers: { authorization: 'Bearer ' + secret },
      followRedirects: false,
      perMessageDeflate: false,
      // Whole files travel in one message, as with the loopback bridge.
      maxPayload: 0,
    })
    socket = ws
    // A request still waiting for the owner ends with the connection that carried it.
    const inflight = new AbortController()
    const requests = new Map<number, AbortController>()
    // The Instance pings regularly. A silent socket is a dead network path.
    const alive = () => {
      clearTimeout(silence)
      silence = setTimeout(() => ws.terminate(), 45_000)
    }
    ws.on('unexpected-response', (_request, response) => {
      // The Instance refused this link: it was stopped, removed or its device revoked.
      const status = response.statusCode ?? 0
      response.resume()
      if (status >= 400 && status < 500) finish(status === 401 ? 'stopped' : 'refused')
      ws.terminate()
    })
    ws.on('open', () => {
      delay = 1000
      alive()
      tell({ type: 'status', online: true })
    })
    ws.on('ping', alive)
    ws.on('message', (data, binary) => {
      if (binary) return
      let message: LinkRequest | LinkCancel
      try {
        message = JSON.parse(String(data))
      } catch {
        return
      }
      // The asker gave up. A question still open on the Mac is withdrawn.
      if (message?.type === 'cancel') return requests.get(message.id)?.abort()
      if (message?.type !== 'request' || !Number.isSafeInteger(message.id)) return
      const request = new AbortController()
      requests.set(message.id, request)
      void answer(message, AbortSignal.any([inflight.signal, request.signal])).then((reply) => {
        requests.delete(message.id)
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(reply))
      })
    })
    ws.on('error', () => {})
    ws.on('close', (code) => {
      inflight.abort()
      clearTimeout(silence)
      if (socket === ws) socket = undefined
      if (finished || quitting) return
      if (code in ended) return finish(ended[code as keyof typeof ended])
      tell({ type: 'status', online: false })
      retry = setTimeout(open, delay)
      delay = Math.min(delay * 2, 30_000)
    })
  }
  open()
}

async function select(folder: string) {
  const path = await resolveRootFolder(folder)
  const root = await folderIdentity(path)
  const token = randomBytes(32).toString('base64url')
  handle = await bridgeHandler({
    folder: path,
    token,
    // A replacement directory at the same path must not inherit the link.
    checkRoot: async (current) => (await folderIdentity(current).catch(() => undefined)) === root,
    control: { enabled: (capability) => enabled.has(capability), approve },
  })
  return { path, name: basename(path) || path, root, token }
}

function quit() {
  quitting = true
  const ws = socket
  if (ws?.readyState === WebSocket.OPEN) {
    // The Instance stops the link as soon as this arrives. No timer is needed.
    ws.send(JSON.stringify({ type: 'quit' }), () => {
      ws.close(quitCode)
      finish('quit')
    })
  } else finish('quit')
}

if (process.send) {
  process.on('message', (message: Parent) => {
    if (message?.type === 'select' && !handle)
      void select(message.folder).then(
        (selected) => tell({ type: 'selected', ...selected }),
        (error: Error) => tell({ type: 'failed', message: error.message }),
      )
    else if (message?.type === 'connect' && handle && !socket)
      try {
        connect(message.origin, message.id, message.secret)
      } catch (error) {
        finish((error as Error).message)
      }
    else if (message?.type === 'quit') quit()
    else if (message?.type === 'control' && Array.isArray(message.enabled))
      enabled = new Set(capabilities.filter((c) => message.enabled.includes(c)))
    else if (message?.type === 'approval' && typeof message.allowed === 'boolean')
      approvals.get(message.id)?.(message.allowed === true)
  })
  // The desktop app went away without quitting cleanly.
  process.once('disconnect', () => {
    if (!finished) quit()
  })
}
