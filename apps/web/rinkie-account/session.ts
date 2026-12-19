import { useCallback, useEffect, useState } from 'react'
import {
  type AccountConfig,
  type AccountSession,
  AccountRejected,
  finishProvider,
  fresh,
  grant,
  providers,
  saveInstance,
  sendCode,
  verifyCode,
  signOut as endSession,
  startProvider,
  type Provider,
} from '../../../packages/access/supabase.ts'
import { api, post } from '../client.ts'

// The browser keeps its own Rinkie account sign-in for this Instance address.
// Desktop windows leave the account to the Rinkie start window instead.
const key = 'rinkie.account'
const pendingKey = 'rinkie.account.pending'
// The sign-in ended by itself (expired or signed out elsewhere). Say so until the next sign-in.
const endedKey = 'rinkie.account.ended'
function mark(ended: boolean) {
  try {
    if (ended) localStorage.setItem(endedKey, '1')
    else localStorage.removeItem(endedKey)
  } catch {
    /* Private browsing. */
  }
}

type Stored = { url: string; session: AccountSession }
function load(config: AccountConfig): AccountSession | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? 'null') as Stored | null
    return stored?.url === config.url ? stored.session : undefined
  } catch {
    return undefined
  }
}
function store(config: AccountConfig, session?: AccountSession) {
  try {
    if (session) localStorage.setItem(key, JSON.stringify({ url: config.url, session }))
    else localStorage.removeItem(key)
  } catch {
    /* Private browsing. The sign-in lasts for this page. */
  }
}

export type InstanceAccount = {
  enabled: boolean
  name: string
  address: string
  claim: { instance: string; subject: string; email: string | null; claimed: string } | null
}

export const inDesktop = () => !!window.rinkieDesktop && location.protocol !== 'file:'

export function deviceName() {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser'
  const os = /iPhone|iPad/.test(ua)
    ? 'iPhone'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X/.test(ua)
        ? 'Mac'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  return os ? browser + ' on ' + os : browser
}

export function useAccountConfig() {
  const [config, setConfig] = useState<AccountConfig | null>()
  useEffect(() => {
    let live = true
    api<Partial<AccountConfig>>('account/config').then(
      (c) => live && setConfig(c.url && c.key ? { url: c.url, key: c.key } : null),
      () => live && setConfig(null),
    )
    return () => {
      live = false
    }
  }, [])
  return config
}

export function useAccount(config: AccountConfig | null | undefined) {
  const [session, setSession] = useState<AccountSession>()
  const [ended, setEnded] = useState(false)
  const [problem, setProblem] = useState('')
  const [methods, setMethods] = useState<Provider[]>()
  useEffect(() => {
    if (!config) return
    setSession(load(config))
    setEnded(localStorage.getItem(endedKey) === '1')
    let live = true
    providers(config).then(
      (p) => live && setMethods(p),
      // Unreachable: offer email so a returning service can still send a code.
      () => live && setMethods(['email']),
    )
    return () => {
      live = false
    }
  }, [config])

  const keep = useCallback(
    (next?: AccountSession) => {
      if (!config) return
      store(config, next)
      setSession(next)
      if (next) {
        mark(false)
        setEnded(false)
      }
    },
    [config],
  )

  // A fresh session, or undefined after the sign-in ended (expired or signed out elsewhere).
  const current = useCallback(async () => {
    if (!config) return
    const now = load(config)
    if (!now) return
    try {
      const next = await fresh(config, now)
      if (next !== now) keep(next)
      return next
    } catch (error) {
      if (error instanceof AccountRejected) {
        keep(undefined)
        mark(true)
        setEnded(true)
        return
      }
      throw error
    }
  }, [config, keep])

  // Finish an Apple or Google sign-in that returned to this page.
  useEffect(() => {
    if (!config) return
    const params = new URLSearchParams(location.search)
    const code = params.get('code')
    let pending: { verifier: string; url: string } | null = null
    try {
      pending = JSON.parse(sessionStorage.getItem(pendingKey) ?? 'null')
      sessionStorage.removeItem(pendingKey)
    } catch {
      /* No pending sign-in. */
    }
    if (!pending || pending.url !== config.url || (!code && !params.get('error'))) return
    history.replaceState(null, '', location.pathname)
    if (!code) return setProblem('Sign-in was cancelled.')
    void finishProvider(config, code, pending.verifier).then(keep, () =>
      setProblem('Couldn’t finish signing in. Try again.'),
    )
  }, [config, keep])

  async function provider(kind: 'apple' | 'google') {
    if (!config) return
    const { url, verifier } = await startProvider(config, kind, location.origin + '/')
    sessionStorage.setItem(pendingKey, JSON.stringify({ verifier, url: config.url }))
    location.assign(url)
  }

  async function signOut() {
    const now = config && load(config)
    keep(undefined)
    mark(false)
    setEnded(false)
    if (config && now) await endSession(config, now)
  }

  // A single-use grant for exactly this Instance address.
  async function grantHere() {
    const now = await current()
    if (!config || !now) throw new Error('Sign in to your Rinkie account first.')
    return grant(config, now, location.origin)
  }

  async function register(account: InstanceAccount) {
    const now = await current()
    if (!config || !now || !account.claim || account.claim.subject !== now.user.id) return
    await saveInstance(config, now, {
      id: account.claim.instance,
      name: account.name,
      address: location.origin,
    })
  }

  // For the sign-in form. Apple and Google leave the page, so not inside desktop windows.
  const actions = {
    send: async (email: string) => {
      if (config) await sendCode(config, email)
    },
    verify: async (email: string, code: string) => {
      if (config) keep(await verifyCode(config, email, code))
    },
    provider: inDesktop() ? undefined : provider,
  }

  return {
    config,
    session,
    ended,
    problem,
    methods,
    actions,
    keep,
    current,
    provider,
    signOut,
    grantHere,
    register,
  }
}
export type Account = ReturnType<typeof useAccount>

export async function signInHere(account: Account, pairing?: string) {
  const grant = await account.grantHere()
  return post<{ device: string }>('account/session', { grant, name: deviceName(), pairing })
}
