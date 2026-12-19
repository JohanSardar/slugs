import { ipcMain, safeStorage, shell, type IpcMainInvokeEvent, type Session } from 'electron'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import {
  type AccountConfig,
  AccountOffline,
  AccountRejected,
  type AccountSession,
  accountConfig,
  finishProvider,
  fresh,
  grant,
  isLoopback,
  listInstances,
  providers,
  type RegisteredInstance,
  saveInstance,
  sendCode,
  signOut as endSession,
  startProvider,
  verifyCode,
} from '../../packages/access/supabase.ts'
import type { LauncherAccountState } from '../web/desktop.ts'

// The desktop keeps the Rinkie account in the main process, encrypted with the
// system keychain. Pages never see account tokens: an Instance receives only a
// single-use grant made for its own address.
type Saved = {
  url: string
  session: AccountSession
  // Instances this app signed in to with the account. Signing out leaves them.
  opened: string[]
  // The local Instance's registry id once it is claimed from this Mac.
  local?: string
  instances?: RegisteredInstance[]
}
export type AccountHost = {
  root: string
  storage: string
  local: string
  write(path: string, data: Buffer | string): void
  isChooser(event: IpcMainInvokeEvent): boolean
  // The primary Instance window that sent this request, with its target and session.
  windowOf(
    event: IpcMainInvokeEvent,
  ): { target: string; origin: string; session: Session } | undefined
  connect(target: string, account: boolean): Promise<{ error?: string }>
  forget(target: string): Promise<void>
}

export function desktopConfig(root: string): AccountConfig | undefined {
  const env = accountConfig(process.env.RINKIE_ACCOUNT_URL, process.env.RINKIE_ACCOUNT_KEY)
  if (env) return env
  // Official builds carry the dedicated project's public URL and publishable key.
  try {
    const file = JSON.parse(readFileSync(join(root, 'account.json'), 'utf8'))
    return accountConfig(file.url, file.key)
  } catch {
    return undefined
  }
}

// The name people see in macOS, such as “Ada’s MacBook Pro”, rather than its network name.
export const computerName = () => {
  if (process.platform === 'darwin')
    try {
      const name = execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8' }).trim()
      if (name) return name.slice(0, 80)
    } catch {}
  return hostname().replace(/\.local$/, '') || 'Computer'
}
const offline = 'Couldn’t reach the Rinkie account service. Showing your last known Instances.'
const unreachable =
  'Couldn’t reach the Rinkie account service. Try again later, or use Rinkie without an account.'
const message = (error: unknown) =>
  error instanceof AccountOffline || error instanceof AccountRejected
    ? error.message
    : 'Something went wrong. Try again.'

export function desktopAccount(host: AccountHost) {
  const config = desktopConfig(host.root)
  const file = join(host.storage, 'account.session')
  let ended = false
  let pendingProvider: AbortController | undefined

  function read(): Saved | undefined {
    if (!config || !existsSync(file)) return
    try {
      const saved = JSON.parse(safeStorage.decryptString(readFileSync(file))) as Saved
      return saved.url === config.url ? saved : undefined
    } catch {
      return undefined
    }
  }
  function save(saved: Saved | undefined) {
    if (!saved) return rmSync(file, { force: true })
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('Unlock system storage to stay signed in.')
    host.write(file, safeStorage.encryptString(JSON.stringify(saved)))
  }
  function start(session: AccountSession) {
    const previous = read()
    // A different account starts with an empty list.
    save(
      previous && previous.session.user.id === session.user.id
        ? { ...previous, session }
        : { url: config!.url, session, opened: [] },
    )
    ended = false
  }
  // A fresh session, or undefined once the sign-in ended.
  async function current(): Promise<Saved | undefined> {
    const saved = read()
    if (!config || !saved) return
    try {
      const session = await fresh(config, saved.session)
      if (session === saved.session) return saved
      const next = { ...saved, session }
      save(next)
      return next
    } catch (error) {
      if (!(error instanceof AccountRejected)) throw error
      ended = true
      await leave(saved)
    }
  }
  async function leave(saved: Saved) {
    save(undefined)
    for (const target of saved.opened) await host.forget(target).catch(() => {})
  }
  async function probe(address: string) {
    try {
      const response = await fetch(address + '/health', {
        signal: AbortSignal.timeout(4000),
        redirect: 'error',
        cache: 'no-store',
      })
      return response.ok && (await response.json()).ok === true
    } catch {
      return false
    }
  }
  function targetOf(saved: Saved, instance: RegisteredInstance) {
    if (instance.id === saved.local) return 'local'
    return instance.address && !isLoopback(instance.address) ? instance.address : undefined
  }

  // Remember where the owner reached a claimed Instance. Moving it to a new
  // address updates the entry the next time a signed-in device opens it.
  async function register(target: string, origin: string, session: Session) {
    const saved = await current().catch(() => undefined)
    if (!config || !saved) return
    const response = await session.fetch(origin + '/api/account', {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
    })
    if (!response.ok) return
    const info = (await response.json()) as {
      name: string
      claim: { instance: string; subject: string } | null
    }
    if (!info.claim || info.claim.subject !== saved.session.user.id) return
    await saveInstance(config, saved.session, {
      id: info.claim.instance,
      name: info.name,
      address: target === 'local' ? host.local : origin,
    })
    if (target === 'local' && saved.local !== info.claim.instance)
      save({ ...(read() ?? saved), local: info.claim.instance })
  }

  // Sign this app in to one Instance with the account. Returns an error message.
  async function signIn(target: string, origin: string, session: Session) {
    const saved = await current()
    if (!config || !saved) return 'Sign in to your Rinkie account first.'
    const code = await grant(config, saved.session, origin)
    let response: Response
    try {
      response = await fetch(origin + '/api/account/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant: code, name: computerName() }),
        redirect: 'error',
        cache: 'no-store',
      })
    } catch {
      return 'Couldn’t reach this Instance. Check the server and network, then try again.'
    }
    const body = await response.json().catch(() => ({}))
    if (!response.ok)
      return response.status === 409
        ? 'This Instance isn’t connected to your account yet. Connect it from a paired device in Settings → Devices.'
        : String(body.error || 'This Instance refused the sign-in.')
    const cookie = response.headers
      .getSetCookie()
      .map((c) => /^rinkie=([^;]+)/.exec(c)?.[1])
      .find(Boolean)
    if (!cookie) return 'This Instance didn’t return a session.'
    await session.cookies.set({
      url: origin,
      name: 'rinkie',
      value: cookie,
      httpOnly: true,
      path: '/',
      secure: origin.startsWith('https:'),
      sameSite: 'strict',
    })
    const latest = read() ?? saved
    if (!latest.opened.includes(target)) save({ ...latest, opened: [...latest.opened, target] })
  }

  async function state(): Promise<LauncherAccountState> {
    if (!config) return { configured: false, methods: [] }
    let error: string | undefined
    const methods = await providers(config).catch((cause) => {
      if (cause instanceof AccountOffline) error = unreachable
      return ['email' as const]
    })
    let saved: Saved | undefined
    try {
      saved = await current()
    } catch (cause) {
      saved = read()
      error = cause instanceof AccountOffline ? offline : message(cause)
    }
    if (!saved) return { configured: true, methods, ended, error }
    error = undefined
    let list = saved.instances ?? []
    if (!error)
      try {
        list = await listInstances(config, saved.session)
        save({ ...saved, instances: list })
      } catch (cause) {
        error = cause instanceof AccountOffline ? offline : message(cause)
      }
    const instances = await Promise.all(
      list.map(async (i) => {
        const target = targetOf(saved, i)
        return {
          id: i.id,
          name: i.name,
          // Loopback addresses mean nothing on another computer.
          address: target && target !== 'local' ? i.address : null,
          status: !target
            ? ('elsewhere' as const)
            : target === 'local' || (await probe(target))
              ? ('online' as const)
              : ('offline' as const),
        }
      }),
    )
    return { configured: true, methods, email: saved.session.user.email, instances, error }
  }

  async function provider(kind: 'apple' | 'google') {
    if (!config) throw new Error('Rinkie accounts aren’t set up in this app.')
    pendingProvider?.abort()
    const abort = new AbortController()
    pendingProvider = abort
    // A loopback redirect (RFC 8252). The code is useless without this verifier.
    const server = createServer()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as { port: number }).port
    try {
      const { url, verifier } = await startProvider(
        config,
        kind,
        'http://127.0.0.1:' + port + '/callback',
      )
      // The browser tab hears the outcome only after the code is exchanged.
      let reply: ((text: string) => void) | undefined
      const code = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Sign-in timed out. Try again.')), 300_000)
        abort.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          reject(new Error('Sign-in was cancelled.'))
        })
        server.on('request', (req, res) => {
          if (!req.url?.startsWith('/callback') || reply) return res.writeHead(404).end()
          const value = new URL(req.url, 'http://127.0.0.1').searchParams.get('code')
          reply = (text) =>
            res
              .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
              .end(
                '<!doctype html><meta charset="utf-8"><title>Rinkie</title><p style="font:16px/1.5 system-ui;margin:3rem auto;max-width:28rem">' +
                  text +
                  '</p>',
              )
          clearTimeout(timer)
          if (value) return resolve(value)
          reply('Sign-in was cancelled. Return to Rinkie.')
          reject(new Error('Sign-in was cancelled.'))
        })
        void shell.openExternal(url).catch(() => reject(new Error('Couldn’t open the browser.')))
      })
      try {
        start(await finishProvider(config, code, verifier))
        reply?.('Signed in. Return to Rinkie. You can close this tab.')
      } catch (cause) {
        reply?.('Sign-in didn’t finish. Return to Rinkie and try again.')
        throw cause
      }
    } finally {
      server.close()
      if (pendingProvider === abort) pendingProvider = undefined
    }
  }

  const guarded =
    <A extends unknown[], R>(work: (...args: A) => Promise<R>) =>
    async (event: IpcMainInvokeEvent, ...args: A) => {
      if (!host.isChooser(event)) throw Error('Open the Rinkie start window first.')
      return work(...args)
    }
  const result = async (work: () => Promise<unknown>) => {
    try {
      await work()
      return {}
    } catch (error) {
      return { error: error instanceof Error ? error.message : message(error) }
    }
  }
  ipcMain.handle('account:state', guarded(state))
  ipcMain.handle(
    'account:send',
    guarded(async (email: unknown) =>
      result(async () => {
        if (!config || typeof email !== 'string') throw new Error('Enter your email address.')
        await sendCode(config, email.trim())
      }),
    ),
  )
  ipcMain.handle(
    'account:verify',
    guarded(async (email: unknown, code: unknown) =>
      result(async () => {
        if (!config || typeof email !== 'string' || typeof code !== 'string')
          throw new Error('Enter the code from your email.')
        start(await verifyCode(config, email.trim(), code))
      }),
    ),
  )
  ipcMain.handle(
    'account:provider',
    guarded(async (kind: unknown) =>
      result(async () => {
        if (kind !== 'apple' && kind !== 'google') throw new Error('Choose Apple or Google.')
        await provider(kind)
      }),
    ),
  )
  ipcMain.handle(
    'account:sign-out',
    guarded(async () => {
      pendingProvider?.abort()
      const saved = read()
      if (!config || !saved) return
      await leave(saved)
      await endSession(config, saved.session)
      ended = false
    }),
  )
  ipcMain.handle(
    'account:open',
    guarded(async (id: unknown) => {
      const saved = read()
      const instance = saved?.instances?.find((i) => i.id === id)
      const target = saved && instance && targetOf(saved, instance)
      if (!target) return { error: 'Open this Instance on the computer it runs on.' }
      return host.connect(target, target !== 'local')
    }),
  )
  // An Instance window connects its own Instance to the account signed in here.
  ipcMain.handle('account:claim', async (event) => {
    const win = host.windowOf(event)
    if (!win) throw Error('Open this Instance in its own window first.')
    return result(async () => {
      const saved = await current()
      if (!config || !saved) throw new Error('Sign in from the Rinkie start window first.')
      const code = await grant(config, saved.session, win.origin)
      const response = await win.session.fetch(win.origin + '/api/account/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant: code }),
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
      })
      if (!response.ok)
        throw new Error(
          String((await response.json().catch(() => ({}))).error || 'Couldn’t connect.'),
        )
      await register(win.target, win.origin, win.session)
    })
  })

  return { config, signIn, register, signedIn: () => !!read() }
}
