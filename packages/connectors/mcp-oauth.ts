import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  refreshAuthorization,
  registerClient,
  startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js'
import {
  checkResourceAllowed,
  resourceUrlFromServerUrl,
} from '@modelcontextprotocol/sdk/shared/auth-utils.js'
import type {
  AuthorizationServerMetadata,
  OAuthClientInformationMixed,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { send, ConnectorError } from './http.ts'
import type { ShippedClient } from './catalog-types.ts'
import { relayCallback, relayState, relayToken } from './relay.ts'

export type Tokens = { access: string; refresh?: string; expires?: Date }
// The service refused the grant, as opposed to being unreachable.
export class OAuthRejected extends Error {}

// Everything needed to renew a sign-in without discovery. Sealed with the account.
export type McpClient = {
  server: string
  issuer: string
  metadata: AuthorizationServerMetadata
  client: OAuthClientInformationMixed
  resource?: string
}
type McpSignIn =
  | { open: true }
  | {
      open?: false
      url: string
      verifier: string
      // The callback registered with this service. The code exchange must repeat it.
      redirect: string
      // The state sent, which the callback returns.
      state: string
      scopes: string[]
      client: McpClient
    }
  | {
      open?: false
      // The person enters `code` at `url`. Nothing calls back: `poll` waits for approval.
      url: string
      code: string
      poll: (signal: AbortSignal) => Promise<Tokens>
      scopes: string[]
      client: McpClient
    }

const local = (url: URL) =>
  process.env.SLUGS_LOCAL_MCP_URLS?.split(',').some((entry) => entry.trim() === url.href) ?? false

// Discovery, registration and tokens use the same guarded transport as tool
// calls: public HTTPS only, no redirects, no proxy. A server on a permitted
// local URL may also host its own authorization endpoints on that origin.
function transport(server: URL, signal?: AbortSignal) {
  const trusted = local(server)
  return async (input: string | URL, init: RequestInit = {}) => {
    let url = new URL(String(input))
    const body = init.body instanceof URLSearchParams ? init.body.toString() : init.body
    const signals = [signal, init.signal].filter((s): s is AbortSignal => !!s)
    const options = { ...init, body, signal: signals.length ? AbortSignal.any(signals) : undefined }
    // Metadata may move within its own origin. Never follow a redirect elsewhere or for a POST.
    const get = (init.method ?? 'GET') === 'GET'
    // Match the Fetch standard's HTTP-redirect fetch algorithm.
    // https://fetch.spec.whatwg.org/#http-redirect-fetch
    const visited = new Set<string>()
    for (;;) {
      visited.add(url.href)
      const response = await send(
        url,
        undefined,
        options,
        trusted && url.origin === server.origin,
        undefined,
        get,
      )
      const location = response.headers.get('location')
      if (response.status < 300 || response.status >= 400 || !location) return response
      await response.body?.cancel().catch(() => {})
      const next = new URL(location, url)
      if (visited.size > 20 || visited.has(next.href) || next.origin !== url.origin)
        throw Error('Unexpected redirect')
      url = next
    }
  }
}

const unavailable = (service: string) =>
  new ConnectorError(service + ' did not complete sign-in discovery. Try again later.', 503)

// RFC 9728 and RFC 8414, as required by the MCP authorization specification.
// A server without published metadata that answers MCP without a credential needs no sign-in.
async function discover(server: URL, service: string, signal?: AbortSignal) {
  const fetchFn = transport(server, signal)
  try {
    const info = await discoverOAuthServerInfo(server, { fetchFn })
    signal?.throwIfAborted()
    if (!info.authorizationServerMetadata) return { info: undefined, fetchFn }
    const resource = info.resourceMetadata?.resource
    if (
      resource &&
      !checkResourceAllowed({
        requestedResource: resourceUrlFromServerUrl(server),
        configuredResource: resource,
      })
    )
      throw new ConnectorError(service + ' published sign-in details for a different address.')
    return { info, fetchFn }
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof ConnectorError) throw error
    throw unavailable(service)
  }
}

function clientMetadataUrl(origin: string) {
  return new URL('/oauth/client.json', origin).href
}
export function clientMetadata(origin: string) {
  return {
    client_id: clientMetadataUrl(origin),
    client_name: 'Slugs',
    redirect_uris: [new URL('/oauth/callback', origin).href],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }
}

// Describes Slugs to services that identify an app by a public address. A local
// Instance has none, so every local Instance shares this one. Connections made with the
// earlier rinkie.vercel.app document keep their stored client id and still refresh.
const localClient = 'https://slugs.eilmer.si/oauth/client.json'

// Most services that accept only one loopback name accept localhost, so offer it first.
function callbacks(redirect: string, answers: (host: string) => boolean) {
  const url = new URL(redirect)
  return ['localhost', '127.0.0.1'].flatMap((name) => {
    url.hostname = name
    return answers(url.host) ? [url.href] : []
  })
}

// Prefer a client Slugs ships for this server, then dynamic registration, then a
// Client ID Metadata Document: the Instance's own on HTTPS, the shared one on loopback.
export async function mcpSignIn(
  serverUrl: string,
  redirect: string,
  options: {
    service: string
    state: string
    // Whether this Instance receives requests for a host.
    answers: (host: string) => boolean
    shipped?: ShippedClient
    // The scopes the server's tools need, when its metadata lists more.
    scopes?: string[]
    signal?: AbortSignal
  },
): Promise<McpSignIn> {
  const server = new URL(serverUrl)
  const { service, signal } = options
  const { info, fetchFn } = await discover(server, service, signal)
  if (!info) {
    const response = await send(
      server,
      undefined,
      {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'slugs', version: '0.1.0' },
          },
        }),
      },
      local(server),
    ).catch(() => undefined)
    await response?.body?.cancel().catch(() => {})
    if (response?.ok) return { open: true }
    throw new ConnectorError(service + ' does not publish a sign-in method Slugs can use.')
  }
  const issuer = info.authorizationServerUrl
  let metadata = info.authorizationServerMetadata!
  const scopes = options.scopes ?? info.resourceMetadata?.scopes_supported ?? []
  const scope = scopes.join(' ') || undefined
  const origin = new URL(redirect).origin
  let client: OAuthClientInformationMixed | undefined
  // A public client with PKCE, unless the server only issues confidential clients.
  // Then use the secret method it lists first: some list a second one they reject.
  const methods = metadata.token_endpoint_auth_methods_supported
  const method =
    !methods || methods.includes('none')
      ? 'none'
      : (methods.find((m) => ['client_secret_basic', 'client_secret_post'].includes(m)) ?? 'none')
  const loopback = /^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(origin)
  const offered = loopback ? callbacks(redirect, options.answers) : [redirect]
  let refused = false
  const { shipped } = options
  // A client without a secret signs in with the device flow when the service offers it.
  // The SDK's type omits this RFC 8628 field; its RFC 8414 parser keeps it.
  const device = (metadata as { device_authorization_endpoint?: unknown })
    .device_authorization_endpoint
  if (shipped && !shipped.relay && !shipped.secret && typeof device === 'string')
    return deviceSignIn(
      { server: server.href, issuer, metadata, client: { client_id: shipped.id } },
      device,
      scopes,
      fetchFn,
      service,
    )
  let state = options.state
  if (shipped?.relay) {
    client = { client_id: shipped.id }
    redirect = relayCallback
    state = relayState(origin, state)
    // The relay adds the secret, so Slugs redeems codes there as a public client.
    metadata = {
      ...metadata,
      token_endpoint: relayToken,
      token_endpoint_auth_methods_supported: ['none'],
    }
  } else if (shipped) {
    if (!loopback || !offered.length)
      throw new ConnectorError(
        service + ' signs in only to Slugs opened on this computer at localhost.',
      )
    client = { client_id: shipped.id, client_secret: shipped.secret }
    redirect = offered[0]
  }
  if (!client && metadata.registration_endpoint)
    for (const callback of offered) {
      client = await registerClient(issuer, {
        metadata,
        fetchFn,
        scope,
        clientMetadata: {
          client_name: 'Slugs',
          // OpenID Connect registration assumes a web app and refuses a loopback callback.
          ...(loopback && { application_type: 'native' }),
          redirect_uris: [callback],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: method,
        },
      }).catch(() => {
        signal?.throwIfAborted()
        refused = true
        return undefined
      })
      if (!client) continue
      redirect = callback
      break
    }
  const https = origin.startsWith('https:')
  if (
    !client &&
    metadata.client_id_metadata_document_supported &&
    https &&
    redirect === new URL('/oauth/callback', origin).href
  )
    client = { client_id: clientMetadataUrl(origin) }
  if (!client && metadata.client_id_metadata_document_supported && loopback) {
    client = { client_id: localClient }
    redirect = offered[0]
  }
  if (!client)
    throw new ConnectorError(
      metadata.client_id_metadata_document_supported && !https
        ? service +
            ' identifies apps by an HTTPS address. Set SLUGS_ORIGIN to this Instance’s public HTTPS address.'
        : refused
          ? service +
            ' did not accept Slugs’ sign-in registration.' +
            (https
              ? ' It may only accept apps it has approved.'
              : ' Some services only register apps on an HTTPS address. Set SLUGS_ORIGIN to one.')
          : service + ' only accepts apps it registered in advance, so Slugs cannot sign in.',
    )
  signal?.throwIfAborted()
  const resource = info.resourceMetadata?.resource ?? resourceUrlFromServerUrl(server).href
  const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
    metadata,
    clientInformation: client,
    redirectUrl: redirect,
    scope,
    state,
    resource: new URL(resource),
  }).catch(() => {
    throw new ConnectorError(service + ' does not support a secure sign-in that Slugs can use.')
  })
  // The SDK appends its prompt even when the service's address already has one.
  const prompt = authorizationUrl.searchParams.getAll('prompt').at(-1)
  if (prompt) authorizationUrl.searchParams.set('prompt', prompt)
  for (const [key, value] of Object.entries(shipped?.authorize ?? {}))
    authorizationUrl.searchParams.set(key, value)
  return {
    url: authorizationUrl.href,
    verifier: codeVerifier,
    redirect,
    state,
    scopes,
    client: { server: server.href, issuer, metadata, client, resource },
  }
}

// RFC 8628 device authorization.
const DeviceAuthorization = z.object({
  device_code: z.string().min(1),
  user_code: z.string().min(1),
  verification_uri: z.url({ protocol: /^https$/ }),
  verification_uri_complete: z.url({ protocol: /^https$/ }).optional(),
  expires_in: z.number().positive(),
  interval: z.number().positive().default(5),
})
const form = (body: Record<string, string>) => ({
  method: 'POST',
  headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(body),
})

async function deviceSignIn(
  c: McpClient,
  endpoint: string,
  scopes: string[],
  fetchFn: ReturnType<typeof transport>,
  service: string,
): Promise<McpSignIn> {
  const client_id = c.client.client_id
  const response = await fetchFn(
    endpoint,
    form({ client_id, ...(scopes.length && { scope: scopes.join(' ') }) }),
  ).catch(() => undefined)
  const started = DeviceAuthorization.safeParse(
    response?.ok ? await response.json().catch(() => undefined) : undefined,
  )
  if (!started.success) throw unavailable(service)
  const d = started.data
  const deadline = Date.now() + d.expires_in * 1000
  async function poll(signal: AbortSignal) {
    const fetchFn = transport(new URL(c.server), signal)
    try {
      // Wait the interval before each request, and 5 seconds more after slow_down (RFC 8628 §3.5).
      for (let wait = d.interval; Date.now() < deadline; ) {
        await sleep(wait * 1000, undefined, { signal })
        const answer = await fetchFn(
          c.metadata.token_endpoint,
          form({
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
            device_code: d.device_code,
            client_id,
          }),
        )
        const result = await answer.json()
        if (result?.error === 'authorization_pending') continue
        if (result?.error === 'slow_down') wait += 5
        else return tokens(result)
      }
      throw new OAuthRejected()
    } catch (error) {
      failure(error, signal)
    }
  }
  return {
    url: d.verification_uri_complete ?? d.verification_uri,
    code: d.user_code,
    poll,
    scopes,
    client: c,
  }
}

function tokens(result: OAuthTokens, previousRefresh?: string): Tokens {
  if (typeof result.access_token !== 'string' || !result.access_token) throw new OAuthRejected()
  const expires =
    result.expires_in == null ? undefined : new Date(Date.now() + Number(result.expires_in) * 1000)
  if (expires && !(+expires > Date.now())) throw new OAuthRejected()
  return { access: result.access_token, refresh: result.refresh_token || previousRefresh, expires }
}

// The SDK raises OAuth errors for rejected grants and other errors for transport.
function failure(error: unknown, signal?: AbortSignal): never {
  signal?.throwIfAborted()
  if (error instanceof OAuthRejected) throw error
  if (error instanceof Error && 'errorCode' in error) throw new OAuthRejected()
  throw new ConnectorError('The sign-in service is unavailable. Try again.', 503)
}

export async function exchangeMcp(
  c: McpClient,
  code: string,
  verifier: string,
  redirect: string,
  signal?: AbortSignal,
) {
  try {
    const result = await exchangeAuthorization(c.issuer, {
      metadata: c.metadata,
      clientInformation: c.client,
      authorizationCode: code,
      codeVerifier: verifier,
      redirectUri: redirect,
      resource: c.resource ? new URL(c.resource) : undefined,
      fetchFn: transport(new URL(c.server), signal),
    })
    return tokens(result)
  } catch (error) {
    failure(error, signal)
  }
}

export async function refreshMcp(c: McpClient, refreshToken: string, signal?: AbortSignal) {
  try {
    const result = await refreshAuthorization(c.issuer, {
      metadata: c.metadata,
      clientInformation: c.client,
      refreshToken,
      resource: c.resource ? new URL(c.resource) : undefined,
      fetchFn: transport(new URL(c.server), signal),
    })
    return tokens(result, refreshToken)
  } catch (error) {
    failure(error, signal)
  }
}
