import { createHash, randomBytes } from 'node:crypto'
import { ConnectorError } from './http.ts'
import { available, effectiveScopes, selection } from './services.ts'
import type { Connection } from './index.ts'

export type OAuthProvider = Exclude<Connection['kind'], 'mcp' | 'webdav'>
export type Tokens = {
  access: string
  refresh?: string
  expires?: Date
  services?: string[]
  scopes?: string[]
}
type Settings = {
  authorize: string
  token: string
  scopeParam: string
  pkce: boolean
  extra?: Record<string, string>
}
const settings: Record<OAuthProvider, Settings> = {
  microsoft: {
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scopeParam: 'scope',
    pkce: true,
  },
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scopeParam: 'scope',
    pkce: true,
    extra: { access_type: 'offline' },
  },
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    scopeParam: 'scope',
    pkce: true,
  },
  slack: {
    authorize: 'https://slack.com/oauth/v2/authorize',
    token: 'https://slack.com/api/oauth.v2.access',
    scopeParam: 'user_scope',
    // Slack PKCE turns the whole app into a public client. Use a confidential client.
    pkce: false,
  },
}

export class OAuthRejected extends Error {}
const unconfigured = () =>
  new ConnectorError('Sign-in is not set up for this service on this Instance.')

function client(provider: OAuthProvider) {
  const prefix = 'RINKIE_' + provider.toUpperCase() + '_'
  const id = process.env[prefix + 'CLIENT_ID']?.trim()
  const secret = process.env[prefix + 'CLIENT_SECRET']?.trim()
  if (!id || !secret) return undefined
  const scopes = process.env[prefix + 'SCOPES']?.split(/[\s,]+/).filter(Boolean)
  return { id, secret, scopes }
}

export function configured(): OAuthProvider[] {
  return (Object.keys(settings) as OAuthProvider[]).filter((p) => {
    const scopes = client(p)?.scopes
    return scopes && available(p, scopes).length
  })
}

export function configuredServices() {
  return configured().flatMap((provider) => available(provider, client(provider)!.scopes!))
}

export function authorization(
  provider: OAuthProvider,
  redirect: string,
  consent = false,
  requested?: string[],
) {
  const c = client(provider)
  if (!c?.scopes || (!c.scopes.length && provider !== 'github')) throw unconfigured()
  const { services, scopes } = selection(provider, c.scopes, requested)
  const s = settings[provider]
  const state = randomBytes(32).toString('base64url')
  const verifier = s.pkce ? randomBytes(32).toString('base64url') : undefined
  const url = new URL(s.authorize)
  const params: Record<string, string | undefined> = {
    client_id: c.id,
    redirect_uri: redirect,
    response_type: 'code',
    state,
    [s.scopeParam]: scopes.join(provider === 'slack' ? ',' : ' ') || undefined,
    code_challenge: verifier && createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: verifier && 'S256',
    ...s.extra,
    prompt: provider === 'google' && consent ? 'consent' : undefined,
  }
  for (const [key, value] of Object.entries(params))
    if (value !== undefined) url.searchParams.set(key, value)
  return { url: url.href, state, verifier, scopes, services }
}

// Token endpoints are fixed provider addresses. Never return or log response bodies.
async function token(
  provider: OAuthProvider,
  params: Record<string, string | undefined>,
  signal?: AbortSignal,
) {
  const c = client(provider)
  if (!c) throw unconfigured()
  const body = new URLSearchParams({ client_id: c.id, client_secret: c.secret })
  for (const [key, value] of Object.entries(params)) if (value) body.set(key, value)
  let response: Response
  try {
    response = await fetch(settings[provider].token, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { accept: 'application/json', 'user-agent': 'Rinkie' },
      body,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw Error('Could not reach the sign-in service.')
  }
  const result = (await response.json().catch(() => null)) as Record<string, unknown> | null
  signal?.throwIfAborted()
  if (response.status >= 500 || response.status === 429 || !result)
    throw new ConnectorError('The sign-in service is unavailable. Try again.')
  // Slack may return a rotated user token directly. Never substitute a bot token.
  const rotatedUser = params.grant_type === 'refresh_token' && result.token_type === 'user'
  const data = (provider === 'slack' && !rotatedUser ? result.authed_user : result) as
    Record<string, unknown> | undefined
  if (
    !response.ok ||
    result.error ||
    (provider === 'slack' && result.ok !== true) ||
    typeof data?.access_token !== 'string' ||
    !data.access_token
  )
    throw new OAuthRejected('The service rejected the sign-in.')
  const expires =
    data.expires_in == null ? undefined : new Date(Date.now() + Number(data.expires_in) * 1000)
  if (expires && !(+expires > Date.now()))
    throw new OAuthRejected('The service issued an expired or invalid token.')
  return {
    access: data.access_token,
    scopes: typeof data.scope === 'string' ? data.scope.split(/[\s,]+/).filter(Boolean) : undefined,
    refresh:
      typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : undefined,
    expires,
  } satisfies Tokens
}

export async function exchange(
  provider: OAuthProvider,
  code: string,
  redirect: string,
  verifier: string | undefined,
  signal?: AbortSignal,
  request?: { services: string[]; scopes: string[] },
): Promise<Tokens> {
  const tokens = await token(
    provider,
    { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier },
    signal,
  )
  if (!request) return tokens
  const scopes = effectiveScopes(provider, request.scopes, tokens.scopes)
  const granted = available(provider, scopes)
  const services = request.services.filter((id) => granted.includes(id))
  if (!services.length)
    throw new ConnectorError(
      'The provider did not grant access to the selected apps. Check the permissions and try again.',
      403,
    )
  return { ...tokens, services, scopes }
}

export function refresh(provider: OAuthProvider, refreshToken: string, signal?: AbortSignal) {
  return token(provider, { grant_type: 'refresh_token', refresh_token: refreshToken }, signal)
}
