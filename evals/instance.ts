import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { InstanceState } from '../packages/contracts/index.ts'

const root = new URL('..', import.meta.url).pathname

export type Client = {
  base: string
  disposable: boolean
  get<T>(path: string): Promise<T>
  send<T>(method: string, path: string, body: unknown): Promise<{ status: number; body: T }>
  close(): Promise<void>
}

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  server.close()
  await once(server, 'close')
  return port
}

function client(base: string, token: string, disposable: boolean, close: () => Promise<void>) {
  async function call(method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + token,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    let parsed: unknown = text
    try {
      parsed = JSON.parse(text)
    } catch {
      // Keep a non-JSON body as text for the trace.
    }
    return { status: res.status, body: parsed }
  }
  return {
    base,
    disposable,
    close,
    async get<T>(path: string) {
      const r = await call('GET', path)
      if (r.status !== 200)
        throw Error(`GET ${path} returned ${r.status}: ${JSON.stringify(r.body)}`)
      return r.body as T
    },
    async send<T>(method: string, path: string, body: unknown) {
      return (await call(method, path, body)) as { status: number; body: T }
    },
  } satisfies Client
}

// The model connection the caller chose, and nothing else from the caller's environment.
const modelSettings = [
  'RINKIE_LOCAL_BASE_URL',
  'RINKIE_LOCAL_MODEL',
  'RINKIE_LOCAL_API_KEY',
  'RINKIE_LOCAL_CONTEXT_WINDOW',
]

// Disposable Instances still running, including one that is starting up.
export const live = new Set<() => Promise<void>>()

/**
 * Start a fresh Instance with its own home, embedded PostgreSQL and ports. HOME points into the
 * same temporary directory, so ~/.config/rinkie/sandboxes.env, Pi credentials and connector or
 * Computer settings from the caller never reach it.
 */
export async function disposable(options: {
  log: string
  keep: boolean
  startupMs: number
  // Settings for this run only, such as a loopback fixture address.
  env?: Record<string, string>
  // Files written under the temporary HOME before start, such as one provider key for Pi.
  files?: Record<string, string>
}) {
  const dir = await mkdtemp(join(tmpdir(), 'rinkie-eval-'))
  for (const [path, text] of Object.entries(options.files ?? {})) {
    await mkdir(dirname(join(dir, path)), { recursive: true, mode: 0o700 })
    await writeFile(join(dir, path), text, { mode: 0o600 })
  }
  const [port, pgPort] = [await freePort(), await freePort()]
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: dir,
    TMPDIR: dir,
    LANG: process.env.LANG ?? 'C.UTF-8',
    RINKIE_HOME: join(dir, 'rinkie'),
    RINKIE_HOST: '127.0.0.1',
    RINKIE_PORT: String(port),
    RINKIE_PG_PORT: String(pgPort),
    RINKIE_USE_PI: '0',
  }
  if (process.env.TZ) env.TZ = process.env.TZ
  for (const name of modelSettings) if (process.env[name]) env[name] = process.env[name]
  Object.assign(env, options.env)
  const log = createWriteStream(options.log, { mode: 0o600 })
  const child: ChildProcess = spawn(process.execPath, ['apps/start.ts'], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Its own process group: Ctrl-C reaches the runner, which then stops the Instance in order.
    detached: true,
  })
  child.stdout?.pipe(log)
  child.stderr?.pipe(log)
  const exited = once(child, 'exit')
  // If the runner dies anyway, the Instance still gets the signal that shuts it down cleanly.
  const orphan = () => child.kill('SIGTERM')
  process.once('exit', orphan)
  let closing: Promise<void> | undefined
  const close = () =>
    (closing ??= (async () => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM')
        const force = setTimeout(() => child.kill('SIGKILL'), 20000)
        await exited
        clearTimeout(force)
      }
      process.off('exit', orphan)
      live.delete(close)
      log.end()
      if (!options.keep) await rm(dir, { recursive: true, force: true })
    })())
  live.add(close)
  const base = `http://127.0.0.1:${port}`
  const pairing = join(env.RINKIE_HOME, 'pairing.txt')
  const deadline = Date.now() + options.startupMs
  try {
    for (;;) {
      if (child.exitCode !== null)
        throw Error('The Instance exited during startup. See ' + options.log)
      if (Date.now() > deadline)
        throw Error('The Instance did not start in time. See ' + options.log)
      const ok = await fetch(base + '/health').then(
        (r) => r.ok,
        () => false,
      )
      if (ok && existsSync(pairing)) break
      await delay(500)
    }
    const code = (await readFile(pairing, 'utf8')).trim()
    const res = await fetch(base + '/api/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    })
    const token = /(?:^|;\s*)rinkie=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1]
    if (!res.ok || !token) throw Error(`Pairing failed with HTTP ${res.status}`)
    // The Instance's own database, for checks that drive the scheduler with a chosen clock.
    const key = (await readFile(join(env.RINKIE_HOME, 'postgres.key'), 'utf8')).trim()
    const database = `postgresql://rinkie:${key}@127.0.0.1:${pgPort}/postgres`
    return { client: client(base, decodeURIComponent(token), true, close), home: dir, database }
  } catch (error) {
    await close()
    throw error
  }
}

export function existing(base: string, token: string) {
  return client(base.replace(/\/+$/, ''), token, false, async () => {})
}

/**
 * Hard facts that make a production send impossible: no connected accounts, no linked Machines,
 * and no configured Computer. An Instance that has any of them is not a test Instance.
 */
export function outboundReach(state: InstanceState) {
  return {
    connections: state.connections.map((c) => ({ id: c.id, kind: c.kind, name: c.name })),
    machines: state.machines.map((m) => ({ id: m.id, name: m.name })),
    computers: state.computers
      .filter((c) => c.location !== 'unconfigured')
      .map((c) => ({ id: c.id, name: c.name, location: c.location })),
  }
}
export type Reach = ReturnType<typeof outboundReach>
export const unreachable = (r: Reach) =>
  !r.connections.length && !r.machines.length && !r.computers.length
