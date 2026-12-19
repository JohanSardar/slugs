import { on } from 'node:events'
import { WebSocket } from 'ws'
import { z } from 'zod'
import type { Capabilities } from 'screen-relay'
import {
  baseUrl,
  batches,
  comboEvents,
  encodeAck,
  encodeInputBatch,
  parseMessage,
  MAX_INPUT_BATCH,
  integer,
  socketTarget,
  streamPath,
  textEvents,
  validToken,
  type InputEvent,
} from 'screen-relay/protocol'

// Only the Instance sees these addresses and credentials. Some providers require
// a second header on both HTTP and WebSocket requests to the private sandbox.
export type RelayTarget = {
  origin: string
  token: string
  headers?: Record<string, string>
  close?: () => void
  input?: {
    connected(): boolean
    capabilities(signal?: AbortSignal): Promise<Capabilities>
    send(body: Uint8Array, signal?: AbortSignal): Promise<number>
  }
}
type Open = (signal: AbortSignal) => Promise<RelayTarget>
type Connection = {
  controller: AbortController
  opening: Promise<RelayTarget>
  target?: RelayTarget
  waiting: number
}
const connections = new Map<string, Connection>()

export function connectedInput(key: string) {
  return connections.get(key)?.target?.input?.connected() ?? false
}

export function closeRelay(key: string) {
  const entry = connections.get(key)
  if (!entry) return
  connections.delete(key)
  if (entry.target) entry.target.close?.()
  else entry.controller.abort()
}
export function relayNotification(message: string) {
  if (message.startsWith('screen:')) closeRelay(message.slice('screen:'.length))
}

export function closeRelays() {
  for (const key of connections.keys()) closeRelay(key)
}

// Guest setup can take longer than an individual view stays on screen.
async function resolve(key: string, open: Open, signal?: AbortSignal) {
  signal?.throwIfAborted()
  let entry = connections.get(key)
  if (!entry) {
    const controller = new AbortController()
    const fresh: Connection = { controller, opening: open(controller.signal), waiting: 0 }
    fresh.opening = fresh.opening
      .then((target) => {
        fresh.target = target
        if (controller.signal.aborted) {
          target.close?.()
          controller.signal.throwIfAborted()
        }
        if (!validToken(target.token)) throw new Error('Invalid relay session.')
        baseUrl(target.origin, target.token)
        return target
      })
      .catch((error) => {
        if (connections.get(key) === fresh) closeRelay(key)
        throw error
      })
    connections.set(key, fresh)
    entry = fresh
  }
  if (entry.target) return entry.target
  if (!signal) {
    entry.waiting++
    try {
      return await entry.opening
    } finally {
      entry.waiting--
    }
  }
  const { promise, reject } = Promise.withResolvers<never>()
  const stop = () => reject(signal.reason)
  signal.addEventListener('abort', stop, { once: true })
  entry.waiting++
  try {
    return await Promise.race([entry.opening, promise])
  } finally {
    signal.removeEventListener('abort', stop)
    if (--entry.waiting === 0 && !entry.target && connections.get(key) === entry) closeRelay(key)
  }
}

async function request(target: RelayTarget, path: string, signal?: AbortSignal, body?: Uint8Array) {
  const response = await fetch(new URL(path, target.origin), {
    signal,
    redirect: 'error',
    method: body ? 'POST' : 'GET',
    headers: {
      ...target.headers,
      Authorization: 'Bearer ' + target.token,
      ...(body ? { 'Content-Type': 'application/octet-stream' } : {}),
    },
    body: body && Buffer.from(body),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('Screen Relay request failed.')
  }
  return response
}

const point = { x: z.number(), y: z.number() }
export const controls = [
  z.object({
    op: z.literal('click'),
    ...point,
    button: z.enum(['left', 'right', 'middle']).optional(),
  }),
  z.object({ op: z.literal('move'), ...point }),
  z.object({
    op: z.literal('scroll'),
    ...point,
    dx: z.int().optional(),
    dy: z.int().describe('Wheel steps, positive down'),
  }),
  z.object({ op: z.literal('type'), text: z.string() }),
  z.object({
    op: z.literal('press'),
    key: z.string().min(1),
    modifiers: z.array(z.string()).optional(),
  }),
] as const
export type Control = z.infer<(typeof controls)[number]>
export const inputOp = (op?: string) => controls.some((c) => c.shape.op.value === op)

function events(action: Control, size: Capabilities): InputEvent[][] {
  if (action.op === 'type') return textEvents(action.text).map((event) => [event])
  if (action.op === 'press') {
    const key =
      action.key.toLowerCase() === 'page_up'
        ? 'PageUp'
        : action.key.toLowerCase() === 'page_down'
          ? 'PageDown'
          : action.key
    return [comboEvents([...(action.modifiers ?? []), key].join('+'))]
  }
  // The engine maps [0, 1] onto [0, extent - 1], including both edge pixels.
  const x = action.x / Math.max(1, size.width - 1),
    y = action.y / Math.max(1, size.height - 1)
  if (action.op === 'click') {
    const button = ({ left: 1, middle: 2, right: 3 } as const)[action.button ?? 'left']
    return [
      [
        { type: 'buttonDown', button, x, y },
        { type: 'buttonUp', button, x, y },
      ],
    ]
  }
  const result: InputEvent[][] = [[{ type: 'pointerMove', x, y }]]
  if (action.op === 'scroll') {
    // As in Vercel's SDK, movement and all wheel records form one gesture.
    integer(
      1 + Math.ceil(Math.abs(action.dx ?? 0) / 10) + Math.ceil(Math.abs(action.dy) / 10),
      1,
      MAX_INPUT_BATCH,
      'scroll event count',
    )
    for (const [axis, count] of [
      ['vertical', action.dy],
      ['horizontal', action.dx ?? 0],
    ] as const) {
      let rest = count
      while (rest) {
        // NSL1 encodes at most ten notches in one wheel record.
        const step = Math.max(-10, Math.min(10, rest))
        result.push([{ type: 'wheel', axis, delta: step * 120, x, y }])
        rest -= step
      }
    }
  }
  return [result.flat()]
}

async function watch(
  target: RelayTarget,
  signal: AbortSignal,
  send: (bytes: Uint8Array) => Promise<void>,
) {
  signal.throwIfAborted()
  const { url, protocols } = socketTarget(
    new URL(target.origin),
    streamPath({ view: true }),
    target.token,
  )
  const socket = new WebSocket(url, protocols, {
    headers: target.headers,
    origin: target.origin,
    followRedirects: false,
    perMessageDeflate: false,
  })
  socket.binaryType = 'arraybuffer'
  try {
    for await (const [packet, binary] of on(socket, 'message', { signal, close: ['close'] })) {
      if (!binary) throw new Error('Expected a binary frame.')
      const bytes = new Uint8Array(packet)
      const frame = parseMessage(bytes)
      if (frame.type !== 'frame') continue
      await send(bytes)
      signal.throwIfAborted()
      socket.send(encodeAck(frame.generation, frame.sequence))
    }
    if (!signal.aborted) throw new Error('Screen Relay disconnected.')
  } finally {
    // Aborting a WebSocket that is still connecting emits an asynchronous error.
    socket.on('error', () => {})
    socket.terminate()
  }
}

export function relayDesktop(key: string, open: Open) {
  // Only a read can reconnect a stale target, for example after a provider wake.
  // A failed input may already have reached the desktop and is never retried.
  async function read<T>(
    signal: AbortSignal | undefined,
    work: (target: RelayTarget) => Promise<T>,
  ): Promise<T> {
    const cached = connections.get(key)?.target
    const target = await resolve(key, open, signal)
    try {
      return await work(target)
    } catch (error) {
      signal?.throwIfAborted()
      if (connections.get(key)?.target === target) closeRelay(key)
      if (cached !== target) throw error
      return work(await resolve(key, open, signal))
    }
  }
  function capabilities(signal?: AbortSignal) {
    return read(signal, async (target) => {
      if (target.input) return { target, size: await target.input.capabilities(signal) }
      const response = await request(target, '/capabilities', signal)
      const size: Capabilities = await response.json()
      return { target, size }
    })
  }
  return {
    ready: async (signal?: AbortSignal) => {
      await resolve(key, open, signal)
    },
    async screenshot(signal?: AbortSignal) {
      return read(signal, async (target) => {
        const response = await request(target, '/screenshot.png', signal)
        const bytes = Buffer.from(await response.arrayBuffer())
        if (
          bytes.length < 24 ||
          bytes.readUInt32BE(0) !== 0x89504e47 ||
          bytes.readUInt32BE(4) !== 0x0d0a1a0a
        )
          throw new Error('Invalid screen image.')
        return bytes
      })
    },
    async watch(signal: AbortSignal, send: (bytes: Uint8Array) => Promise<void>) {
      const target = await resolve(key, open, signal)
      let started = false
      try {
        return await watch(target, signal, (frame) => {
          started = true
          return send(frame)
        })
      } catch (error) {
        // The engine may have restarted while this viewer was paused. Only
        // reconnect a stale endpoint before delivery. Never replay a stream.
        if (started || signal.aborted) throw error
        const next = await capabilities(signal)
        if (next.target === target) throw error
        return watch(next.target, signal, send)
      }
    },
    // The owner chooses one direction at a time. A write is never retried.
    async clipboard(text: string | undefined, authorize: () => Promise<void>, signal: AbortSignal) {
      const { target } = await capabilities(signal)
      await authorize()
      const bytes = text === undefined ? undefined : Buffer.from(text)
      const response = await request(target, '/clipboard', signal, bytes)
      const result = await response.json()
      if (bytes === undefined) {
        if (typeof result.text !== 'string') throw new Error('Invalid clipboard response.')
        return result.text as string
      }
      if (result.length !== bytes.length) throw new Error('Incomplete clipboard write.')
    },
    async prepare(action: Control, signal?: AbortSignal) {
      const { target, size } = await capabilities(signal)
      const payloads = batches(events(action, size), size.max_input_batch).map((group) => ({
        count: group.length,
        body: encodeInputBatch(group),
      }))
      return async (authorize: () => Promise<void>) => {
        for (const payload of payloads) {
          await authorize()
          signal?.throwIfAborted()
          const applied = target.input
            ? await target.input.send(payload.body, signal)
            : (await (await request(target, '/input', signal, payload.body)).json()).applied
          if (applied !== payload.count) throw new Error('Incomplete screen input.')
        }
      }
    },
  }
}
export type Desktop = ReturnType<typeof relayDesktop>
