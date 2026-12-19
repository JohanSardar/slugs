import type { App } from './models.ts'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import {
  createHash,
  createPublicKey,
  randomBytes,
  verify as cryptoVerify,
  type JsonWebKeyInput,
} from 'node:crypto'
import { z } from 'zod'
import { type DB, Problem, digest, id } from '../../packages/db/index.ts'
import { pair, redeem, seal, unseal } from '../../packages/access/index.ts'
import {
  connectorFailure,
  credential,
  linkAccount,
  prepareRenewal,
  reconnectTarget,
  saveRenewal,
  type LinkedAccount,
} from '../../packages/tools/connections.ts'
import { discover, invoke } from '../../packages/connectors/index.ts'
import { webdavToken, webdavUser } from '../../packages/connectors/webdav.ts'
import { ConnectorError } from '../../packages/connectors/http.ts'
import { machineList } from '../../packages/machines/index.ts'
import { closeFolder } from './folders.ts'
import { closeLink } from './links.ts'
const text = z.string().trim().min(1)
const grants = z.record(text, z.enum(['read', 'write']))
export function accountRoutes(app: App, db: DB) {
  localSignIn(app, db)
  app.post('/api/connections', async (c) => {
    const option = z
      .union([
        z.object({
          name: text,
          kind: z.enum(['github', 'mcp', 'google', 'slack']),
          token: text.optional(),
          url: z.url().optional(),
        }),
        z.strictObject({
          name: text,
          kind: z.literal('microsoft'),
          token: text,
          url: z.never().optional(),
        }),
        z.strictObject({
          name: text,
          kind: z.literal('webdav'),
          username: z.string(),
          token: z.string(),
          url: z.url(),
        }),
      ])
      .parse(await c.req.json())
    if (option.kind === 'mcp' && !option.url) throw new Problem('Add the MCP server address.')
    if (option.url) {
      const u = new URL(option.url)
      if (u.username || u.password || u.search || u.hash)
        throw new Problem(
          option.kind === 'webdav'
            ? 'Enter the WebDAV folder URL without credentials, a query or a fragment.'
            : 'Use the token field for credentials.',
        )
      if (option.kind === 'webdav') {
        if (!u.pathname.endsWith('/')) u.pathname += '/'
        option.url = u.href
      }
    }
    try {
      if (option.kind === 'webdav') option.token = webdavToken(option.username, option.token)
      return c.json({ id: await linkAccount(db, option, c.req.raw.signal, c.get('device')) })
    } catch (error) {
      if (error instanceof ConnectorError) connectorFailure(error)
      if (error instanceof Problem || c.req.raw.signal.aborted) throw error
      throw new Problem('Could not connect. Check the address and credential.')
    }
  })
  app.patch('/api/connections/:id/approval', async (c) => {
    const account = c.req.param('id')
    const { askFirst, approvalRevision } = z
      .strictObject({ askFirst: z.boolean(), approvalRevision: z.int32() })
      .parse(await c.req.json())
    await db.tx(async (tx) => {
      const updated = await tx.first(
        `update connections set ask_first=$2,approval_revision=approval_revision+1
         where id=$1 and approval_revision=$3 returning id`,
        [account, askFirst, approvalRevision],
      )
      if (!updated) throw new Problem('This connection changed. Review Ask first.', 409)
      tx.emit('connection.changed', {}, { account, askFirst })
    })
    return c.json({ ok: true })
  })
  app.post('/api/connections/:id/reconnect', async (c) => {
    const input = z
      .strictObject({
        version: z.int(),
        token: z.string().optional(),
        confirmSameAccount: z.boolean().optional(),
      })
      .safeParse(await c.req.json())
    if (!input.success)
      throw new Problem(
        'Reconnect with the current version and credential. Use Add connection for a different service, name or address.',
      )
    const { version, token, confirmSameAccount } = input.data
    const target = await reconnectTarget(db, c.req.param('id'), version)
    const signal = c.req.raw.signal
    let value = token?.trim()
    if (target.kind === 'webdav') {
      if (!target.encrypted || !token) throw new Problem('Enter the WebDAV app password.')
      try {
        value = webdavToken(webdavUser(unseal(target.encrypted, target.id)), token)
      } catch (error) {
        if (error instanceof ConnectorError) connectorFailure(error)
        throw new Problem('Could not open the saved WebDAV username. Check the Instance vault key.')
      }
    }
    const renewal = await prepareRenewal(target, { token: value }, signal)
    if (renewal.confirm && !confirmSameAccount) return c.json({ confirm: true })
    return c.json({ id: await saveRenewal(db, renewal, c.get('device'), signal) })
  })
  app.post('/api/connections/:id/refresh', async (c) => {
    const a = await db.one<LinkedAccount>('select * from connections where id=$1', [
      c.req.param('id'),
    ])
    const token = await credential(db, a, c.req.raw.signal)
    // Native actions reflect the services approved at sign-in. Rediscovery
    // would replace them with the provider's entire static catalog.
    if (a.kind !== 'mcp' && a.kind !== 'webdav') return c.json({ ok: true })
    const caps = await discover(
      { kind: a.kind, url: a.url ?? undefined, token },
      c.req.raw.signal,
    ).catch(async (error) => {
      if (error instanceof ConnectorError) {
        await db.tx(async (tx) => {
          c.req.raw.signal.throwIfAborted()
          const changed = await tx.first(
            'update connections set error=$2 where id=$1 and version=$3 and error is distinct from $2 returning id',
            [a.id, error.message, a.version],
          )
          if (changed) tx.emit('connection.changed', {}, { account: a.id })
        })
      }
      return connectorFailure(error)
    })
    await db.tx(async (tx) => {
      await tx.one(
        `update connections set capabilities=$2,version=version+1,
         error=case when kind in ('mcp','webdav') then null else error end
         where id=$1 and version=$3 returning id`,
        [a.id, JSON.stringify(caps), a.version],
      )
      tx.emit('connection.changed', {}, { account: a.id })
    })
    return c.json({ ok: true })
  })
  app.post('/api/connections/:id/read', async (c) => {
    const a = await db.one<LinkedAccount>('select * from connections where id=$1', [
      c.req.param('id'),
    ])
    const { tool, args } = z
      .object({ tool: text, args: z.record(text, z.unknown()) })
      .parse(await c.req.json())
    if (!a.capabilities.find((cap) => cap.name === tool && cap.readOnly))
      throw new Problem('Choose a read-only action.')
    const token = await credential(db, a, c.req.raw.signal)
    return c.json({
      result: await invoke(
        { kind: a.kind, url: a.url ?? undefined, token, capabilities: a.capabilities },
        tool,
        args,
        c.req.raw.signal,
      ).catch(connectorFailure),
    })
  })
  app.post('/api/machines', async (c) => {
    const { name, url, token } = z
      .object({ name: text, url: z.url(), token: text })
      .parse(await c.req.json())
    const endpoint = new URL(url)
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
      throw new Problem('Use the token field for pairing.')
    const key = id()
    try {
      await machineList({ url, token }, '', c.req.raw.signal)
    } catch {
      throw new Problem('Check that the Machine is reachable and its token is current.')
    }
    await db.tx(async (tx) => {
      await tx.all('insert into machines(id,name,url,encrypted) values($1,$2,$3,$4)', [
        key,
        name,
        url,
        seal(token, key),
      ])
      tx.emit('machine.connected', {}, { machine: key })
    })
    return c.json({ id: key })
  })
  for (const table of ['connections', 'machines'] as const) {
    app.patch('/api/' + table + '/:id', async (c) => {
      const account = c.req.param('id')
      const body = z.looseObject({ version: z.int() }).parse(await c.req.json())
      const { version } = body
      await db.tx(async (tx) => {
        const stale = () => new Problem('Access changed. Reload and review the latest grants.', 409)
        if (table === 'connections' && 'personalAccess' in body) {
          const { personalAccess } = z
            .strictObject({
              personalAccess: z.enum(['read', 'write']).nullable(),
              version: z.int(),
            })
            .parse(body)
          const updated = await tx.first(
            `update connections set personal_access=$2, revoked_personal='{}',
               grants=grants - array(select id from owner_personal_rinks),version=version+1
             where id=$1 and version=$3 and kind<>'webdav' returning id`,
            [account, personalAccess, version],
          )
          if (!updated) throw stale()
          tx.emit('access.changed', {}, { table, account, personalAccess })
          return
        }
        const access = grants.parse(body.grants)
        const list = Object.keys(access)
        if ((await tx.all('select id from rinks where id=any($1)', [list])).length !== list.length)
          throw new Problem('Unknown Rink')
        const reset = table === 'connections' ? ",personal_access=null,revoked_personal='{}'" : ''
        const updated = await tx.first(
          `update ${table} set grants=$2,version=version+1${reset} where id=$1 and version=$3 returning id`,
          [account, access, version],
        )
        if (!updated) throw stale()
        tx.emit('access.changed', {}, { table, account, grants: access })
      })
      return c.json({ ok: true })
    })
    app.delete(`/api/${table}/:id`, async (c) => {
      await db.tx(async (tx) => {
        await tx.all('delete from ' + table + ' where id=$1', [c.req.param('id')])
        tx.emit('access.removed', {}, { table, account: c.req.param('id') })
      })
      if (table === 'machines') {
        await closeFolder(c.req.param('id'))
        closeLink(c.req.param('id'), 4002)
      }
      return c.json({ ok: true })
    })
  }
}

// Owner-managed sign-in on this Instance, independent of pairing codes and of
// any Rinkie account: passkeys, single-use recovery codes and an optional OIDC
// provider the owner runs, such as Authentik, Keycloak or Authelia. Each one
// only creates a device here, as redeeming a pairing code does. The owner adds
// and removes them from a device that is already paired.
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url')
const unb64 = (s: string) => Buffer.from(s, 'base64url')
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest()

// The CBOR subset WebAuthn uses: integers, byte and text strings, arrays, maps, simple values.
function cbor(buf: Buffer, at = 0): [unknown, number] {
  const head = buf[at++]
  if (head === undefined) throw new Problem('Malformed passkey data.')
  const major = head >> 5
  const info = head & 31
  let n: number
  if (info < 24) n = info
  else if (info === 24) n = buf.readUInt8(at++)
  else if (info === 25) {
    n = buf.readUInt16BE(at)
    at += 2
  } else if (info === 26) {
    n = buf.readUInt32BE(at)
    at += 4
  } else if (info === 27) {
    n = Number(buf.readBigUInt64BE(at))
    at += 8
  } else throw new Problem('Malformed passkey data.')
  if (major === 0) return [n, at]
  if (major === 1) return [-1 - n, at]
  if (major === 2) return [buf.subarray(at, at + n), at + n]
  if (major === 3) return [buf.toString('utf8', at, at + n), at + n]
  if (major === 4 || major === 5) {
    const items: unknown[] = []
    for (let i = 0; i < n * (major === 5 ? 2 : 1); i++) {
      const [v, next] = cbor(buf, at)
      items.push(v)
      at = next
    }
    if (major === 4) return [items, at]
    const map = new Map<unknown, unknown>()
    for (let i = 0; i < items.length; i += 2) map.set(items[i], items[i + 1])
    return [map, at]
  }
  if (major === 7 && info >= 20 && info <= 22) return [[false, true, null][info - 20], at]
  throw new Problem('Malformed passkey data.')
}

type Key = { jwk: JsonWebKeyInput['key']; alg: number }
// COSE (RFC 9053) to JWK for ES256, EdDSA and RS256.
function coseKey(map: Map<unknown, unknown>): Key {
  const kty = map.get(1)
  const alg = map.get(3) as number
  const bytes = (label: number) => b64(map.get(label) as Buffer)
  if (kty === 2 && alg === -7 && map.get(-1) === 1)
    return { alg, jwk: { kty: 'EC', crv: 'P-256', x: bytes(-2), y: bytes(-3) } }
  if (kty === 1 && alg === -8 && map.get(-1) === 6)
    return { alg, jwk: { kty: 'OKP', crv: 'Ed25519', x: bytes(-2) } }
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: 'RSA', n: bytes(-1), e: bytes(-2) } }
  throw new Problem('This passkey uses an algorithm Rinkie does not support.')
}

function verifySignature(key: Key, data: Buffer, signature: Buffer) {
  const publicKey = createPublicKey({ key: key.jwk, format: 'jwk' })
  if (key.alg === -8) return cryptoVerify(null, data, publicKey, signature)
  return cryptoVerify('sha256', data, publicKey, signature)
}

function authData(data: Buffer, rpId: string) {
  if (data.length < 37 || !data.subarray(0, 32).equals(sha(rpId)))
    throw new Problem('This passkey belongs to another address.', 401)
  const flags = data[32]
  // User present and user verified, as requested.
  if (!(flags & 0x01) || !(flags & 0x04))
    throw new Problem('Confirm with your passkey’s lock, such as Touch ID, and try again.', 401)
  return { flags, counter: data.readUInt32BE(33) }
}

function clientData(json: string, type: string, origin: string) {
  let parsed: { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean }
  try {
    parsed = JSON.parse(unb64(json).toString('utf8'))
  } catch {
    throw new Problem('Malformed passkey data.')
  }
  if (parsed.type !== type || parsed.origin !== origin || parsed.crossOrigin)
    throw new Problem('This passkey response was made for another page.', 401)
  return parsed.challenge ?? ''
}

// WebAuthn Level 3 §15.1 recommends 300000–600000 ms when user verification is required.
const ceremony = 300_000
type Pending = { origin: string; device?: string; expires: number }
const ceremonies = new Map<string, Pending>()
function begin(pending: Omit<Pending, 'expires'>) {
  const now = Date.now()
  for (const [k, v] of ceremonies) if (v.expires <= now) ceremonies.delete(k)
  const challenge = b64(randomBytes(32))
  ceremonies.set(challenge, { ...pending, expires: now + ceremony })
  return challenge
}
function finish(challenge: string, origin: string, device?: string) {
  const pending = ceremonies.get(challenge)
  ceremonies.delete(challenge)
  if (
    !pending ||
    pending.expires <= Date.now() ||
    pending.origin !== origin ||
    pending.device !== device
  )
    throw new Problem('This passkey request expired. Start again.', 401)
}

/** A new device on this Instance, the same as redeeming a pairing code. */
async function signInDevice(c: Context, db: DB, name: string) {
  const { token, device } = await redeem(db, await pair(db, name))
  setCookie(c, 'rinkie', token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
    secure: instanceOrigin(c).startsWith('https:'),
  })
  return device
}

const recoveryAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const normalize = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '')
function recoveryCode() {
  const bytes = randomBytes(25)
  const chars = [...bytes].map((b) => recoveryAlphabet[b % 32]).join('')
  return chars.match(/.{5}/g)!.join('-')
}
// The owner did not choose this number. See reports/next/mac-control.
const recoveryCount = 10

type Oidc = { issuer: string; client: string; secret?: string }
const oidcConfig = (): Oidc | undefined =>
  process.env.RINKIE_OIDC_ISSUER && process.env.RINKIE_OIDC_CLIENT_ID
    ? {
        issuer: process.env.RINKIE_OIDC_ISSUER,
        client: process.env.RINKIE_OIDC_CLIENT_ID,
        secret: process.env.RINKIE_OIDC_CLIENT_SECRET || undefined,
      }
    : undefined
type Discovery = {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  jwks_uri: string
}
async function getJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const u = new URL(url)
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback))
    throw new Problem('The sign-in provider must use HTTPS.', 502)
  let response: Response
  try {
    response = await fetch(u, { ...init, redirect: 'error' })
  } catch {
    throw new Problem('Couldn’t reach the sign-in provider. Paired devices keep working.', 503)
  }
  if (!response.ok) throw new Problem('The sign-in provider refused this request.', 502)
  return (await response.json()) as T
}
async function discoverIssuer(config: Oidc, signal: AbortSignal) {
  const found = await getJson<Discovery>(
    config.issuer.replace(/\/+$/, '') + '/.well-known/openid-configuration',
    { signal },
  )
  // OpenID Connect Discovery §4.3: the document must name the configured issuer exactly.
  if (found.issuer !== config.issuer)
    throw new Problem('The sign-in provider named another issuer.', 502)
  return found
}
const jwtAlgs: Record<string, string | null> = { RS256: 'sha256', ES256: 'sha256', EdDSA: null }
async function verifyIdToken(
  token: string,
  config: Oidc,
  found: Discovery,
  nonce: string,
  signal: AbortSignal,
) {
  const [h, p, s] = token.split('.')
  let header: { alg?: string; kid?: string }
  let claims: {
    iss?: string
    aud?: string | string[]
    azp?: string
    exp?: number
    nonce?: string
    sub?: string
    email?: string
  }
  try {
    header = JSON.parse(unb64(h).toString('utf8'))
    claims = JSON.parse(unb64(p).toString('utf8'))
  } catch {
    throw new Problem('The sign-in provider returned a malformed token.', 502)
  }
  if (!header.alg || !(header.alg in jwtAlgs))
    throw new Problem('The sign-in provider used an unsupported signature.', 502)
  const { keys } = await getJson<{ keys: (JsonWebKeyInput['key'] & { kid?: string })[] }>(
    found.jwks_uri,
    { signal },
  )
  const jwk = keys.find((k) => (header.kid ? k.kid === header.kid : true))
  if (!jwk) throw new Problem('The sign-in provider’s signing key is unknown.', 502)
  const key = createPublicKey({ key: jwk, format: 'jwk' })
  const ok = cryptoVerify(
    jwtAlgs[header.alg],
    Buffer.from(h + '.' + p),
    header.alg === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key,
    unb64(s),
  )
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (
    !ok ||
    claims.iss !== config.issuer ||
    !audiences.includes(config.client) ||
    (audiences.length > 1 && claims.azp !== config.client) ||
    typeof claims.exp !== 'number' ||
    claims.exp * 1000 <= Date.now() ||
    claims.nonce !== nonce ||
    !claims.sub
  )
    throw new Problem('The sign-in provider’s answer did not check out. Start again.', 401)
  return { subject: claims.iss + ' ' + claims.sub, email: claims.email }
}
const notice = (message: string, home = false) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark">${home ? '<meta http-equiv="refresh" content="0;url=/">' : ''}<title>Rinkie</title><p style="font:16px/1.5 system-ui;margin:3rem auto;max-width:28rem;padding:0 1rem">${message}</p>`

const passkeyResponse = z.object({
  id: z.string().min(1),
  response: z.object({
    clientDataJSON: z.string(),
    attestationObject: z.string().optional(),
    authenticatorData: z.string().optional(),
    signature: z.string().optional(),
  }),
})
const deviceName = z.string().trim().min(1).max(80)

// The address this request reached, as the Instance's own address check sees it.
function instanceOrigin(c: Context) {
  const host = c.req.header('host')
  const configured = process.env.RINKIE_ORIGIN && new URL(process.env.RINKIE_ORIGIN)
  return configured && configured.host === host ? configured.origin : 'http://' + host
}

function localSignIn(app: App, db: DB) {
  const origin = instanceOrigin
  const rpId = (c: Context) => new URL(origin(c)).hostname
  const owner = async () => {
    await db.all(
      `insert into local_sign_in(kind,key,value) values('owner','handle',$1) on conflict do nothing`,
      [JSON.stringify({ handle: b64(randomBytes(32)) })],
    )
    return (
      await db.one<{ value: { handle: string } }>(
        `select value from local_sign_in where kind='owner'`,
      )
    ).value.handle
  }

  // What a sign-in page may offer. It names no account and no key.
  app.get('/auth/local', async (c) => {
    const rows = await db.all<{ kind: string }>(
      `select distinct kind from local_sign_in where kind<>'owner'`,
    )
    const kinds = new Set(rows.map((r) => r.kind))
    return c.json({
      passkey: kinds.has('passkey'),
      recovery: kinds.has('recovery'),
      oidc: !!oidcConfig() && kinds.has('oidc'),
    })
  })

  // Paired devices manage sign-in methods.
  app.get('/api/local-sign-in', async (c) => {
    const rows = await db.all<{
      kind: string
      key: string
      value: { name?: string; email?: string }
      created: Date
    }>(
      `select kind,key,value,created from local_sign_in where kind in ('passkey','oidc','recovery') order by created`,
    )
    return c.json({
      passkeys: rows
        .filter((r) => r.kind === 'passkey')
        .map((r) => ({ id: r.key, name: r.value.name, created: r.created })),
      recoveryCodes: rows.filter((r) => r.kind === 'recovery').length,
      oidc: {
        configured: !!oidcConfig(),
        linked: rows
          .filter((r) => r.kind === 'oidc')
          .map((r) => ({ id: r.key, email: r.value.email ?? null, created: r.created })),
      },
    })
  })
  app.post('/api/local-sign-in/passkeys/options', async (c) => {
    const handle = await owner()
    const existing = await db.all<{ key: string }>(
      `select key from local_sign_in where kind='passkey'`,
    )
    return c.json({
      challenge: begin({ origin: origin(c), device: c.get('device') }),
      rp: { id: rpId(c), name: 'Rinkie' },
      user: { id: handle, name: 'owner', displayName: 'Rinkie owner' },
      pubKeyCredParams: [-7, -8, -257].map((alg) => ({ type: 'public-key', alg })),
      timeout: ceremony,
      attestation: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: existing.map((e) => ({ type: 'public-key', id: e.key })),
    })
  })
  app.post('/api/local-sign-in/passkeys', async (c) => {
    const { name, credential: cred } = z
      .strictObject({ name: deviceName, credential: passkeyResponse })
      .parse(await c.req.json())
    finish(
      clientData(cred.response.clientDataJSON, 'webauthn.create', origin(c)),
      origin(c),
      c.get('device'),
    )
    const [attestation] = cbor(unb64(cred.response.attestationObject ?? ''))
    const data = (attestation as Map<string, unknown>)?.get?.('authData')
    if (!Buffer.isBuffer(data)) throw new Problem('Malformed passkey data.')
    const { flags } = authData(data, rpId(c))
    if (!(flags & 0x40)) throw new Problem('Malformed passkey data.')
    const length = data.readUInt16BE(53)
    const id = b64(data.subarray(55, 55 + length))
    if (id !== cred.id) throw new Problem('Malformed passkey data.')
    const [cose] = cbor(data, 55 + length)
    const key = coseKey(cose as Map<unknown, unknown>)
    await db.tx(async (tx) => {
      const added = await tx.first(
        `insert into local_sign_in(kind,key,value) values('passkey',$1,$2) on conflict do nothing returning key`,
        [id, JSON.stringify({ ...key, counter: data.readUInt32BE(33), name })],
      )
      if (!added) throw new Problem('This passkey is already added.', 409)
      tx.emit('sign-in.changed')
    })
    return c.json({ id })
  })
  app.post('/api/local-sign-in/recovery', async (c) => {
    const codes = Array.from({ length: recoveryCount }, recoveryCode)
    await db.tx(async (tx) => {
      // A new set replaces every earlier code.
      await tx.all(`delete from local_sign_in where kind='recovery'`)
      for (const code of codes)
        await tx.all(`insert into local_sign_in(kind,key) values('recovery',$1)`, [
          digest(normalize(code)),
        ])
      tx.emit('sign-in.changed')
    })
    return c.json({ codes })
  })
  app.delete('/api/local-sign-in/:kind/:id', async (c) => {
    const kind = z.enum(['passkey', 'oidc']).parse(c.req.param('kind'))
    await db.tx(async (tx) => {
      await tx.one(`delete from local_sign_in where kind=$1 and key=$2 returning key`, [
        kind,
        c.req.param('id'),
      ])
      tx.emit('sign-in.changed')
    })
    return c.json({ ok: true })
  })

  // Sign-in on a new device.
  app.post('/auth/local/passkey/options', async (c) => {
    return c.json({
      challenge: begin({ origin: origin(c) }),
      rpId: rpId(c),
      timeout: ceremony,
      userVerification: 'required',
      allowCredentials: [],
    })
  })
  app.post('/auth/local/passkey', async (c) => {
    const { name, credential: cred } = z
      .strictObject({ name: deviceName, credential: passkeyResponse })
      .parse(await c.req.json())
    const json = cred.response.clientDataJSON
    finish(clientData(json, 'webauthn.get', origin(c)), origin(c))
    const data = unb64(cred.response.authenticatorData ?? '')
    const { counter } = authData(data, rpId(c))
    const stored = await db.first<{ value: Key & { counter: number } }>(
      `select value from local_sign_in where kind='passkey' and key=$1`,
      [cred.id],
    )
    if (
      !stored ||
      !verifySignature(
        stored.value,
        Buffer.concat([data, sha(unb64(json))]),
        unb64(cred.response.signature ?? ''),
      )
    )
      throw new Problem('This passkey is not set up for this Instance.', 401)
    // A counter that goes backwards suggests a cloned authenticator (WebAuthn §6.1.1).
    const moved = await db.first(
      `update local_sign_in set value=jsonb_set(value,'{counter}',to_jsonb($2::bigint))
       where kind='passkey' and key=$1 and ($2=0 or (value->>'counter')::bigint < $2) returning key`,
      [cred.id, counter],
    )
    if (!moved)
      throw new Problem(
        'This passkey looks copied. Sign in another way and review your passkeys.',
        401,
      )
    return c.json({ device: await signInDevice(c, db, name) })
  })
  app.post('/auth/local/recovery', async (c) => {
    const { code, name } = z
      .strictObject({ code: z.string().min(1).max(100), name: deviceName })
      .parse(await c.req.json())
    const used = await db.first(
      `delete from local_sign_in where kind='recovery' and key=$1 returning key`,
      [digest(normalize(code))],
    )
    if (!used) throw new Problem('This recovery code is not valid or was already used.', 401)
    return c.json({ device: await signInDevice(c, db, name) })
  })

  // OIDC authorization code flow with PKCE. The state travels in a sealed cookie
  // that only this browser holds, so an abandoned sign-in leaves nothing behind.
  async function start(c: Context, mode: 'link' | 'signin', device?: string, name?: string) {
    const config = oidcConfig()
    if (!config) throw new Problem('No sign-in provider is set up on this Instance.', 404)
    const found = await discoverIssuer(config, c.req.raw.signal)
    const state = b64(randomBytes(32))
    const nonce = b64(randomBytes(32))
    const verifier = b64(randomBytes(32))
    const redirect = origin(c) + '/auth/oidc/callback'
    setCookie(
      c,
      'rinkie_oidc',
      seal(JSON.stringify({ state, nonce, verifier, mode, device, name, redirect }), 'oidc'),
      {
        path: '/auth/oidc',
        httpOnly: true,
        sameSite: 'Lax',
        secure: redirect.startsWith('https:'),
      },
    )
    const url = new URL(found.authorization_endpoint)
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: config.client,
      redirect_uri: redirect,
      scope: 'openid email',
      state,
      nonce,
      code_challenge: b64(sha(verifier)),
      code_challenge_method: 'S256',
    }).toString()
    return url.href
  }
  app.post('/api/local-sign-in/oidc', async (c) => {
    return c.json({ url: await start(c, 'link', c.get('device')) })
  })
  app.get('/auth/oidc/start', async (c) => {
    const name = deviceName.safeParse(c.req.query('name')).data ?? 'Signed in with your provider'
    return c.redirect(await start(c, 'signin', undefined, name))
  })
  app.get('/auth/oidc/callback', async (c) => {
    const config = oidcConfig()
    const sealed = getCookie(c, 'rinkie_oidc')
    deleteCookie(c, 'rinkie_oidc', { path: '/auth/oidc' })
    let saved: {
      state: string
      nonce: string
      verifier: string
      mode: 'link' | 'signin'
      device?: string
      name?: string
      redirect: string
    }
    try {
      saved = JSON.parse(unseal(sealed ?? '', 'oidc'))
    } catch {
      return c.html(notice('This sign-in is no longer active. Start again from Rinkie.'), 400)
    }
    const code = c.req.query('code')
    if (
      !config ||
      !code ||
      c.req.query('state') !== saved.state ||
      saved.redirect !== origin(c) + '/auth/oidc/callback'
    )
      return c.html(notice('This sign-in did not finish. Start again from Rinkie.'), 400)
    try {
      const found = await discoverIssuer(config, c.req.raw.signal)
      const tokens = await getJson<{ id_token?: string }>(found.token_endpoint, {
        method: 'POST',
        signal: c.req.raw.signal,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          ...(config.secret
            ? {
                authorization:
                  'Basic ' +
                  Buffer.from(
                    encodeURIComponent(config.client) + ':' + encodeURIComponent(config.secret),
                  ).toString('base64'),
              }
            : {}),
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: saved.redirect,
          client_id: config.client,
          code_verifier: saved.verifier,
        }),
      })
      if (!tokens.id_token) throw new Problem('The sign-in provider returned no identity.', 502)
      const who = await verifyIdToken(tokens.id_token, config, found, saved.nonce, c.req.raw.signal)
      if (saved.mode === 'link') {
        // Only a device that is still paired can add this account.
        const linked = await db.tx(async (tx) => {
          if (
            !(await tx.first('select id from devices where id=$1 and revoked is null', [
              saved.device,
            ]))
          )
            return false
          await tx.all(
            `insert into local_sign_in(kind,key,value) values('oidc',$1,$2)
             on conflict (kind,key) do update set value=excluded.value`,
            [who.subject, JSON.stringify({ email: who.email })],
          )
          tx.emit('sign-in.changed')
          return true
        })
        return c.html(
          notice(
            linked
              ? 'Your account can now sign in to this Instance. You can close this page.'
              : 'The device that started this was revoked. Nothing changed.',
          ),
          linked ? 200 : 403,
        )
      }
      if (
        !(await db.first(`select key from local_sign_in where kind='oidc' and key=$1`, [
          who.subject,
        ]))
      )
        return c.html(
          notice(
            'This account is not set up to sign in here. Ask the owner to add it from a paired device.',
          ),
          403,
        )
      await signInDevice(c, db, saved.name ?? 'Signed in with your provider')
      return c.html(notice('Signed in. Opening Rinkie…', true))
    } catch (error) {
      if (error instanceof Problem) return c.html(notice(error.message), error.status as 400)
      throw error
    }
  })
}
