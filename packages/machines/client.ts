import { lookup } from 'node:dns'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { handoff, type Handoff } from '../access/handoff.ts'
import type { ControlAction, ControlResult } from './control.ts'
import type { DirEntry } from './path.ts'

const TOKEN_PATTERN = /^[\x21-\x7e]+$/

export type Machine = {
  url: string
  token: string
  handoff?: Handoff
}

export class MachineBridgeError extends Error {
  readonly status?: number
  readonly code?: string

  constructor(message: string, options?: { status?: number; code?: string; cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'MachineBridgeError'
    this.status = options?.status
    this.code = options?.code
  }
}

const loopbackList = new BlockList()
loopbackList.addSubnet('127.0.0.0', 8, 'ipv4')
loopbackList.addAddress('::1', 'ipv6')

function isLoopbackIp(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return loopbackList.check(address, 'ipv4')
  if (family === 6) return loopbackList.check(address, 'ipv6')
  return false
}

function isLoopbackHost(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return bare === 'localhost' || isLoopbackIp(bare)
}

function buildEndpointUrl(machineUrl: string, endpoint: string, path?: string): URL {
  let base: URL
  try {
    base = new URL(machineUrl)
  } catch {
    throw new MachineBridgeError('Invalid Machine URL')
  }

  if (base.username || base.password || base.search || base.hash) {
    throw new MachineBridgeError('Machine URL must not contain credentials, query, or fragment')
  }

  if (base.protocol !== 'https:' && base.protocol !== 'http:') {
    throw new MachineBridgeError('Machine URL must use https: or loopback http:')
  }

  if (base.protocol === 'http:' && !isLoopbackHost(base.hostname)) {
    throw new MachineBridgeError('Plain HTTP is only allowed for loopback Machine URLs')
  }

  const basePath = base.pathname.replace(/\/+$/, '')
  const target = new URL(base.origin + basePath + endpoint)
  if (path !== undefined) target.searchParams.set('path', path)
  return target
}

function abortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason
  return new DOMException('Machine request aborted', 'AbortError')
}

function parseErrorMessage(body: Uint8Array, status: number, secretToken: string): string {
  if (body.byteLength > 0 && body.byteLength <= 4096) {
    try {
      const parsed = JSON.parse(Buffer.from(body).toString('utf8')) as { error?: unknown }
      if (
        typeof parsed.error === 'string' &&
        parsed.error.length > 0 &&
        !parsed.error.includes(secretToken)
      ) {
        return parsed.error
      }
    } catch {
      // Ignore non-JSON error bodies
    }
  }
  return `Machine bridge request failed with HTTP ${status}`
}

async function sendBridgeRequest(
  machine: Machine,
  method: 'GET' | 'PUT' | 'POST',
  endpoint: string,
  path: string | undefined,
  body?: Uint8Array,
  signal?: AbortSignal,
  contentType = 'application/octet-stream',
): Promise<{ status: number; body: Uint8Array }> {
  if (signal?.aborted) {
    throw abortError(signal)
  }
  if (typeof machine.token !== 'string' || !TOKEN_PATTERN.test(machine.token)) {
    throw new MachineBridgeError('Invalid Machine token')
  }
  if (path !== undefined && typeof path !== 'string') {
    throw new MachineBridgeError('Path must be a string')
  }

  const url = buildEndpointUrl(machine.url, endpoint, path)
  const isHttp = url.protocol === 'http:'
  const requestFn = isHttp ? httpRequest : httpsRequest

  const headers: Record<string, string> = {
    authorization: `Bearer ${machine.token}`,
    'user-agent': 'Rinkie-Machine-Client',
  }
  let payload: Buffer | undefined
  if (body !== undefined) {
    payload = Buffer.from(body.buffer, body.byteOffset, body.byteLength)
    headers['content-type'] = contentType
    headers['content-length'] = String(payload.byteLength)
  }

  return new Promise<{ status: number; body: Uint8Array }>((resolve, reject) => {
    let settled = false
    const finishError = (error: unknown) => {
      if (settled) return
      settled = true
      reject(error)
    }

    const req = requestFn(
      url,
      {
        // Fresh direct socket: never follows redirects and never honors third-party HTTP proxy env vars.
        agent: false,
        method,
        headers,
        signal,
        lookup: isHttp
          ? (hostname, options, done) => {
              lookup(hostname, { all: true }, (err, addresses) => {
                if (err) return done(err, '', 0)
                const allowed = addresses.filter((entry) => isLoopbackIp(entry.address))
                if (allowed.length === 0) {
                  return done(
                    new MachineBridgeError(
                      'Plain HTTP Machine destination resolved outside loopback',
                    ),
                    '',
                    0,
                  )
                }
                if (options.all) done(null, allowed)
                else done(null, allowed[0].address, allowed[0].family)
              })
            }
          : undefined,
      },
      (res) => {
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400) {
          res.destroy()
          finishError(
            new MachineBridgeError('Machine bridge redirects are not allowed', { status }),
          )
          return
        }

        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
        })
        res.on('error', (error) => {
          finishError(
            signal?.aborted
              ? abortError(signal)
              : new MachineBridgeError('Machine bridge response failed', {
                  code: (error as NodeJS.ErrnoException).code,
                  cause: error,
                }),
          )
        })
        res.on('end', () => {
          if (settled) return
          if (!res.complete) {
            finishError(
              signal?.aborted
                ? abortError(signal)
                : new MachineBridgeError('Machine bridge response was truncated'),
            )
            return
          }
          settled = true
          const combined = chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks)
          const bytes = new Uint8Array(combined.buffer, combined.byteOffset, combined.byteLength)
          resolve({ status, body: bytes })
        })
      },
    )

    req.on('error', (error) => {
      if (signal?.aborted) {
        finishError(abortError(signal))
        return
      }
      if (error instanceof MachineBridgeError) {
        finishError(error)
        return
      }
      const code = (error as NodeJS.ErrnoException).code
      finishError(
        new MachineBridgeError(
          code ? `Machine bridge unreachable (${code})` : 'Machine bridge unreachable',
          { code, cause: error },
        ),
      )
    })

    handoff(req, () => req.end(payload), finishError, machine.handoff)
  })
}

export async function machineList(
  machine: Machine,
  path: string,
  signal?: AbortSignal,
): Promise<DirEntry[]> {
  const response = await sendBridgeRequest(machine, 'GET', '/v1/list', path, undefined, signal)
  if (response.status !== 200) {
    throw new MachineBridgeError(parseErrorMessage(response.body, response.status, machine.token), {
      status: response.status,
    })
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(response.body).toString('utf8'))
  } catch {
    throw new MachineBridgeError('Machine bridge returned invalid JSON')
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('entries' in parsed) ||
    !Array.isArray((parsed as { entries: unknown }).entries)
  ) {
    throw new MachineBridgeError('Machine bridge returned malformed directory listing')
  }
  const entries: DirEntry[] = []
  for (const item of (parsed as { entries: unknown[] }).entries) {
    if (
      typeof item !== 'object' ||
      item === null ||
      typeof (item as { name?: unknown }).name !== 'string' ||
      typeof (item as { directory?: unknown }).directory !== 'boolean'
    ) {
      throw new MachineBridgeError('Machine bridge returned malformed directory entry')
    }
    entries.push({
      name: (item as { name: string }).name,
      directory: (item as { directory: boolean }).directory,
    })
  }
  return entries
}

export async function machineRead(
  machine: Machine,
  path: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const response = await sendBridgeRequest(machine, 'GET', '/v1/file', path, undefined, signal)
  if (response.status !== 200) {
    throw new MachineBridgeError(parseErrorMessage(response.body, response.status, machine.token), {
      status: response.status,
    })
  }
  return response.body
}

export async function machineWrite(
  machine: Machine,
  path: string,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<void> {
  if (!(bytes instanceof Uint8Array)) {
    throw new MachineBridgeError('File content must be a Uint8Array')
  }
  const response = await sendBridgeRequest(machine, 'PUT', '/v1/file', path, bytes, signal)
  if (response.status !== 204 && response.status !== 200) {
    throw new MachineBridgeError(parseErrorMessage(response.body, response.status, machine.token), {
      status: response.status,
    })
  }
}

/**
 * Ask the Mac that shared this Machine to act. The owner must have turned the
 * capability on for this Machine on the Mac and must allow this request there.
 * `from` names the asker in the question the owner sees.
 */
export async function machineControl(
  machine: Machine,
  action: ControlAction,
  options: { from?: string; signal?: AbortSignal } = {},
): Promise<ControlResult> {
  const body = new TextEncoder().encode(JSON.stringify({ action, from: options.from }))
  const response = await sendBridgeRequest(
    machine,
    'POST',
    '/v1/control',
    undefined,
    body,
    options.signal,
    'application/json',
  )
  if (response.status !== 200) {
    throw new MachineBridgeError(parseErrorMessage(response.body, response.status, machine.token), {
      status: response.status,
    })
  }
  try {
    return JSON.parse(Buffer.from(response.body).toString('utf8')) as ControlResult
  } catch {
    throw new MachineBridgeError('Machine bridge returned invalid JSON')
  }
}
