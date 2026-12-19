import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
} from 'node:crypto'
import { chmodSync, closeSync, constants, lstatSync, openSync, readdirSync } from 'node:fs'
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { ModelsError, type Credential, type CredentialStore } from '@earendil-works/pi-ai'
import { z } from 'zod'
import { Problem } from '../db/index.ts'

const installation = z.object({ key: z.hex().length(64), deviceId: z.uuid() })

function protect(path: string, directory = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return false
  if (
    (directory ? !stat.isDirectory() : !stat.isFile()) ||
    (process.getuid && stat.uid !== process.getuid())
  ) {
    throw Error('Unsafe model credential path')
  }
  const mode = directory ? 0o700 : 0o600
  if ((stat.mode & 0o777) !== mode) chmodSync(path, mode)
  return true
}

async function install(dir: string) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  protect(dir, true)
  const path = join(dir, 'key')
  if (!protect(path)) {
    if (readdirSync(dir).some((name) => name.endsWith('.sqlite')) && !protect(path)) {
      throw Error('Restore the missing model credential key')
    }
    // Publish only a fully written key, even if the API and worker start together.
    const temp = join(dir, randomUUID())
    const value = { key: randomBytes(32).toString('hex'), deviceId: randomUUID() }
    await writeFile(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true })
    try {
      await link(temp, path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    } finally {
      await unlink(temp)
    }
    protect(path)
  }
  const raw = await readFile(path, 'utf8')
  try {
    const data = installation.parse(JSON.parse(raw))
    return { key: Buffer.from(data.key, 'hex'), deviceId: data.deviceId }
  } catch {
    throw Error('Invalid model credential key')
  }
}

// Import only literal keys and currently usable access tokens. Never evaluate Pi
// command or environment references, or give its refresh tokens to a writer.
const literal = z.string().refine((s) => !!s.trim() && !/^!|\$[A-Za-z_{]/.test(s))
const piEntry = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('api_key'),
    key: literal,
    env: z.record(z.string(), literal).optional(),
  }),
  z.looseObject({ type: z.literal('oauth'), access: z.string().min(1), expires: z.number() }),
])

async function readPi() {
  const result = new Map<string, Credential>()
  try {
    const file = await readFile(join(homedir(), '.pi/agent/auth.json'), 'utf8')
    for (const [id, raw] of Object.entries(JSON.parse(file) ?? {})) {
      if (id === 'local') continue
      const entry = piEntry.safeParse(raw).data
      if (entry?.type === 'api_key') result.set(id, entry)
      else if (entry && entry.expires > Date.now()) result.set(id, { ...entry, refresh: '' })
    }
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw Error('Cannot read Pi credentials')
    }
  }
  return result
}

// Yield while another request holds the SQLite writer lock. Blocking the event
// loop here would deadlock a refresh in this very process.
async function locked<T>(operation: () => T, signal?: AbortSignal): Promise<T> {
  for (;;) {
    signal?.throwIfAborted()
    try {
      return operation()
    } catch (error) {
      if (!(error instanceof Error && 'errcode' in error && error.errcode === 5)) throw error
      await delay(10, undefined, { signal })
    }
  }
}

export async function openCredentials(home: string, localUrl?: string) {
  const dir = join(home, 'models')
  const { key, deviceId } = await install(dir)
  const usePi = process.env.RINKIE_USE_PI === '1'
  // A changed endpoint must never receive the prior server's saved API key.
  const localId = localUrl && 'local:' + createHash('sha256').update(localUrl).digest('hex')
  const owner = (id: string) => (id === 'local' && localId ? localId : id)
  const localKey = process.env.RINKIE_LOCAL_API_KEY
  let reading: ReturnType<typeof readPi> | undefined
  async function external() {
    const entries = usePi
      ? await (reading ??= readPi().finally(() => {
          reading = undefined
        }))
      : new Map<string, Credential>()
    if (localUrl) entries.set('local', { type: 'api_key', key: localKey })
    return entries
  }

  const path = (id: string) => join(dir, encodeURIComponent(id) + '.sqlite')
  function seal(id: string, value: Credential) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(owner(id)))
    return Buffer.concat([
      iv,
      cipher.update(JSON.stringify(value)),
      cipher.final(),
      cipher.getAuthTag(),
    ])
  }
  function unseal(id: string, value: Uint8Array): Credential {
    const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
    cipher.setAAD(Buffer.from(owner(id)))
    cipher.setAuthTag(value.subarray(-16))
    return JSON.parse(
      Buffer.concat([cipher.update(value.subarray(12, -16)), cipher.final()]).toString(),
    )
  }

  function row(db: DatabaseSync, id: string) {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='auth'").get()) return
    return db.prepare('SELECT rowid, kind, sealed FROM auth WHERE provider=?').get(owner(id))
  }
  async function read(id: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (!protect(path(id))) return
    const db = new DatabaseSync(path(id))
    try {
      return await locked(() => row(db, id), signal)
    } finally {
      db.close()
    }
  }

  type Row = ReturnType<typeof row>
  async function value(id: string, stored: Row) {
    if (!stored || stored.kind === 'external') return (await external()).get(id)
    return stored.sealed instanceof Uint8Array ? unseal(id, stored.sealed) : undefined
  }

  // Bind an edit to this installation, the operator settings and the exact
  // encrypted row. Never publish a guessable digest of a key.
  const revision = (stored: Row) =>
    createHmac('sha256', key)
      .update(
        JSON.stringify([
          localId,
          localUrl && process.env.RINKIE_LOCAL_MODEL,
          localUrl && localKey,
          stored,
        ]),
      )
      .digest('base64url')

  // One transaction per provider. A slow OAuth exchange leaves other providers
  // free to sign in or disconnect. Process death releases the lock automatically.
  async function change(
    id: string,
    update?: Parameters<CredentialStore['modify']>[1],
    signal?: AbortSignal,
    local?: { expected: string; restore?: boolean; send?: () => void },
  ) {
    signal?.throwIfAborted()
    const file = path(id)
    if (!protect(file))
      closeSync(
        openSync(file, constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600),
      )
    const db = new DatabaseSync(file)
    try {
      await locked(() => db.exec('BEGIN IMMEDIATE'), signal)
      signal?.throwIfAborted()
      const stored = row(db, id)
      if (local && revision(stored) !== local.expected)
        throw new Problem('Local settings changed. Refresh and review them before saving.', 409)
      if (local?.send) {
        local.send()
        return
      }
      const current =
        update && stored?.sealed instanceof Uint8Array ? unseal(id, stored.sealed) : undefined
      // Refresh callbacks only see Rinkie's own credential, never Pi's.
      const next = await update?.(current)
      if (update && !next) return stored ? current : (await external()).get(id)
      db.exec('CREATE TABLE IF NOT EXISTS auth(provider TEXT PRIMARY KEY, kind TEXT, sealed BLOB)')
      // Record restores as well as disconnects. INSERT OR REPLACE allocates
      // a new rowid even when a previous choice is selected again.
      db.prepare('INSERT OR REPLACE INTO auth VALUES (?, ?, ?)').run(
        owner(id),
        local?.restore ? 'external' : (next?.type ?? null),
        next ? seal(id, next) : null,
      )
      await locked(() => db.exec('COMMIT'))
      return next
    } catch (error) {
      // Pi includes the token endpoint's response in the refresh error and cause.
      if (error instanceof ModelsError && error.code === 'oauth') {
        throw new ModelsError('oauth', 'Could not refresh the provider sign-in')
      }
      throw error
    } finally {
      db.close()
    }
  }

  const credentials: CredentialStore = {
    async read(id, options) {
      return value(id, await read(id, options?.signal))
    },
    async list(options) {
      options?.signal?.throwIfAborted()
      const all = new Map([...(await external())].map(([id, value]) => [id, value.type]))
      for (const file of readdirSync(dir)) {
        if (!file.endsWith('.sqlite')) continue
        const id = decodeURIComponent(file.slice(0, -'.sqlite'.length))
        const stored = await read(id, options?.signal)
        if (!stored || stored.kind === 'external') continue
        if (stored.kind === 'api_key' || stored.kind === 'oauth') all.set(id, stored.kind)
        else all.delete(id)
      }
      return [...all].map(([providerId, type]) => ({ providerId, type }))
    },
    modify: (id, update, options) => change(id, update, options?.signal),
    async delete(id, options) {
      await change(id, undefined, options?.signal)
    },
  }
  return {
    credentials,
    deviceId,
    async local() {
      const stored = await read('local')
      const credential = await value('local', stored)
      return {
        revision: revision(stored),
        override: !!localUrl && !!stored?.sealed,
        credential: credential?.type === 'api_key' ? credential : undefined,
      }
    },
    async saveLocal(expected: string, next: Credential | null | 'restore') {
      const update = next && next !== 'restore' ? async () => next : undefined
      await change('local', update, undefined, { expected, restore: next === 'restore' })
    },
    async dispatch(expected: string, send: () => void, signal?: AbortSignal) {
      await change('local', undefined, signal, { expected, send })
    },
  }
}
