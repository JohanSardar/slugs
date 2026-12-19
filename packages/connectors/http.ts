import { lookup } from 'node:dns'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { Readable } from 'node:stream'
import { handoff, type Handoff } from '../access/handoff.ts'

const special = new BlockList()
for (const range of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
  '2001::/23',
  '2001:db8::/32',
  '2002::/16',
  '3fff::/20',
]) {
  const [address, bits] = range.split('/')
  special.addSubnet(address, Number(bits), address.includes(':') ? 'ipv6' : 'ipv4')
}
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

export function isPublic(address: string) {
  if (isIP(address) === 4) return !special.check(address)
  return globalV6.check(address, 'ipv6') && !special.check(address, 'ipv6')
}

// Adapters send strings or byte buffers. Use a fresh socket
// with validation in its actual DNS lookup so a second resolution cannot rebind.
// node:http does not follow redirects or forward credentials to a proxy.
export async function send(
  url: URL,
  token: string | undefined,
  init: RequestInit,
  local: boolean | 'loopback' = false,
  guard?: Handoff,
  redirects = false,
) {
  const allowed = (address: string) =>
    local === 'loopback' ? address === '127.0.0.1' || address === '::1' : local || isPublic(address)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    (isIP(host) && !allowed(host))
  )
    throw Error('Invalid destination')
  const headers = new Headers(init.headers)
  // Node flushes headers immediately for Expect, before the send callback.
  if (guard && headers.has('expect')) throw Error('Unexpected request header')
  headers.set('user-agent', 'Slugs')
  if (token) headers.set('authorization', 'Bearer ' + token)
  const request = url.protocol === 'https:' ? https : http
  return new Promise<Response>((resolve, reject) => {
    const req = request(
      url,
      {
        agent: false,
        method: init.method,
        headers: Object.fromEntries(headers),
        signal: init.signal ?? undefined,
        lookup(hostname, options, done) {
          lookup(hostname, { all: true }, (err, addresses) => {
            const match = addresses?.filter((a) => allowed(a.address))
            if (err || !match?.length) return done(err ?? Error('Private destination'), '', 0)
            if (options.all) done(null, match)
            else done(null, match[0].address, match[0].family)
          })
        },
      },
      (res) => {
        const status = res.statusCode!
        if (status < 200 || (status >= 300 && status < 400 && !redirects)) {
          res.destroy()
          reject(Error('Unexpected response'))
          return
        }
        try {
          const responseHeaders = new Headers()
          for (const [key, value] of Object.entries(res.headers)) {
            if (value) responseHeaders.set(key, String(value))
          }
          const empty = status === 204 || status === 205
          if (empty) res.resume()
          resolve(
            new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), {
              status,
              headers: responseHeaders,
            }),
          )
        } catch (error) {
          res.destroy()
          reject(error)
        }
      },
    )
    req.on('error', reject)
    handoff(req, () => req.end(init.body), reject, guard)
  })
}
// Only locally authored messages may cross the API and tool receipt boundaries.
export class ConnectorError extends Error {
  status: number
  unconfirmed: boolean
  constructor(message: string, status = 502, unconfirmed = false) {
    super(message)
    this.status = status
    this.unconfirmed = unconfirmed
  }
}

// The service refused the credential, so the account needs signing in again.
export class SignInRejected extends ConnectorError {}

export function authenticationError(service: string, token?: string) {
  return new SignInRejected(
    token
      ? service + ' did not accept authentication. Check the credential or reconnect.'
      : service + ' requires sign-in. Reconnect this account.',
    409,
  )
}
