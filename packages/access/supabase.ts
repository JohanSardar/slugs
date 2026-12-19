// Optional Rinkie account client for the dedicated Rinkie Supabase project.
// Runs in browsers, Node and Electron. No Supabase SDK, no storage of its own.
// The account proves who is signing in. It never authorizes Instance access by
// itself: an Instance accepts only a single-use grant bound to its own address.

export type AccountConfig = { url: string; key: string }
export type AccountUser = { id: string; email?: string }
export type AccountSession = {
  access: string
  refresh: string
  // Unix seconds.
  expires: number
  user: AccountUser
}
export type Provider = 'apple' | 'google' | 'email'
export type RegisteredInstance = {
  id: string
  name: string
  address: string | null
  seen: string
}

// The service could not be reached. Existing sign-ins and paired devices still work.
export class AccountOffline extends Error {}
// The account service refused the request (bad code, expired or revoked session).
export class AccountRejected extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function accountConfig(url?: string, key?: string): AccountConfig | undefined {
  if (!url?.trim() || !key?.trim()) return
  return { url: accountOrigin(url.trim()), key: key.trim() }
}

const loopback = ['localhost', '127.0.0.1', '[::1]']
export const isLoopback = (address: string) => loopback.includes(new URL(address).hostname)
export function accountOrigin(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback.includes(url.hostname)))
    throw new Error('The Rinkie account service needs HTTPS.')
  return url.origin
}

async function call<T>(
  config: AccountConfig,
  path: string,
  init: { method?: string; body?: unknown; token?: string; signal?: AbortSignal; prefer?: string },
): Promise<T> {
  let response: Response
  let text: string
  try {
    response = await fetch(config.url + path, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      signal: init.signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      headers: {
        apikey: config.key,
        ...(init.token ? { Authorization: 'Bearer ' + init.token } : {}),
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(init.prefer ? { Prefer: init.prefer } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
    text = await response.text()
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new AccountOffline('Couldn’t reach the Rinkie account service.')
  }
  let data: Record<string, unknown> = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    /* A proxy error page. */
  }
  if (response.status >= 500 || response.status === 429) {
    throw new AccountOffline(
      response.status === 429
        ? // Supabase says how long to wait, for example before sending another code.
          String(data.msg || 'Too many attempts. Wait a minute and try again.')
        : 'The Rinkie account service is unavailable. Try again later.',
    )
  }
  if (!response.ok) {
    const reason = String(data.msg ?? data.error_description ?? data.message ?? data.error ?? '')
    throw new AccountRejected(response.status, reason || 'The Rinkie account service refused this.')
  }
  return data as T
}

type TokenResponse = {
  access_token: string
  refresh_token: string
  expires_at?: number
  expires_in: number
  user: { id: string; email?: string }
}
function session(data: TokenResponse): AccountSession {
  if (!data.access_token || !data.refresh_token || !data.user?.id)
    throw new AccountRejected(401, 'The Rinkie account service returned no session.')
  return {
    access: data.access_token,
    refresh: data.refresh_token,
    expires: data.expires_at ?? Math.floor(Date.now() / 1000) + data.expires_in,
    user: { id: data.user.id, email: data.user.email },
  }
}

// Which sign-in methods the project enables. A hard fact from the project's settings.
export async function providers(config: AccountConfig, signal?: AbortSignal) {
  const settings = await call<{ external?: Record<string, boolean>; disable_signup?: boolean }>(
    config,
    '/auth/v1/settings',
    { signal },
  )
  const on = settings.external ?? {}
  return (['apple', 'google', 'email'] as const).filter((p) => on[p])
}

export async function sendCode(config: AccountConfig, email: string, signal?: AbortSignal) {
  await call(config, '/auth/v1/otp', { body: { email, create_user: true }, signal })
}

export async function verifyCode(
  config: AccountConfig,
  email: string,
  token: string,
  signal?: AbortSignal,
) {
  try {
    return session(
      await call<TokenResponse>(config, '/auth/v1/verify', {
        body: { type: 'email', email, token: token.replace(/\s/g, '') },
        signal,
      }),
    )
  } catch (error) {
    if (error instanceof AccountRejected && error.status < 500)
      throw new AccountRejected(
        error.status,
        'That code is wrong or has expired. Request a new one.',
      )
    throw error
  }
}

function base64url(bytes: Uint8Array) {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
// Authorization code with PKCE. The code is useless without the verifier kept by the caller.
export async function startProvider(
  config: AccountConfig,
  provider: 'apple' | 'google',
  redirect: string,
) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = base64url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  )
  const query = new URLSearchParams({
    provider,
    redirect_to: redirect,
    code_challenge: challenge,
    code_challenge_method: 's256',
  })
  return { url: config.url + '/auth/v1/authorize?' + query, verifier }
}

export async function finishProvider(
  config: AccountConfig,
  code: string,
  verifier: string,
  signal?: AbortSignal,
) {
  try {
    return session(
      await call<TokenResponse>(config, '/auth/v1/token?grant_type=pkce', {
        body: { auth_code: code, code_verifier: verifier },
        signal,
      }),
    )
  } catch (error) {
    if (error instanceof AccountRejected && error.status < 500)
      throw new AccountRejected(error.status, 'That sign-in didn’t finish. Try again.')
    throw error
  }
}

// Refresh when the access token is about to expire. A rejected refresh means the
// sign-in ended (expired, signed out elsewhere or deleted): the caller forgets it.
export async function fresh(
  config: AccountConfig,
  current: AccountSession,
  signal?: AbortSignal,
): Promise<AccountSession> {
  if (current.expires - Date.now() / 1000 > 60) return current
  return session(
    await call<TokenResponse>(config, '/auth/v1/token?grant_type=refresh_token', {
      body: { refresh_token: current.refresh },
      signal,
    }),
  )
}

export async function signOut(config: AccountConfig, current: AccountSession) {
  // Ends this sign-in only. An unreachable service still forgets it locally.
  await call(config, '/auth/v1/logout?scope=local', {
    method: 'POST',
    token: current.access,
  }).catch(() => {})
}

// A single-use proof for one Instance address. The Instance redeems it itself.
export async function grant(config: AccountConfig, current: AccountSession, address: string) {
  const code = await call<unknown>(config, '/rest/v1/rpc/rinkie_grant', {
    body: { address: new URL(address).origin },
    token: current.access,
  })
  if (typeof code !== 'string') throw new AccountRejected(500, 'No sign-in grant was returned.')
  return code
}

export type Redeemed = { owner: string; email: string | null; session: string | null }
export async function redeem(
  config: AccountConfig,
  code: string,
  address: string,
  signal?: AbortSignal,
): Promise<Redeemed | undefined> {
  const rows = await call<Redeemed[]>(config, '/rest/v1/rpc/rinkie_redeem', {
    body: { code, address },
    signal,
  })
  return Array.isArray(rows) ? rows[0] : undefined
}

export async function listInstances(config: AccountConfig, current: AccountSession) {
  return call<RegisteredInstance[]>(
    config,
    '/rest/v1/rinkie_instances?select=id,name,address,seen&order=seen.desc',
    { token: current.access },
  )
}

export async function saveInstance(
  config: AccountConfig,
  current: AccountSession,
  instance: { id: string; name: string; address: string | null },
) {
  await call(config, '/rest/v1/rinkie_instances?on_conflict=owner,id', {
    body: { ...instance, seen: new Date().toISOString() },
    token: current.access,
    prefer: 'resolution=merge-duplicates,return=minimal',
  })
}

export async function removeInstance(config: AccountConfig, current: AccountSession, id: string) {
  await call(config, '/rest/v1/rinkie_instances?id=eq.' + encodeURIComponent(id), {
    method: 'DELETE',
    token: current.access,
    prefer: 'return=minimal',
  })
}
