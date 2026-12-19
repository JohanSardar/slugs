import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import pg from 'pg'
import { z } from 'zod'
import type { PoolClient, QueryResultRow } from 'pg'

// Slugs was named Rinkie. On first start, move its former folders once so the owner's data stays.
const formerFolders = ['.rinkie', '.config/rinkie']
for (const [former, next] of formerFolders.map((f) => [f, f.replace('rinkie', 'slugs')]))
  if (!existsSync(join(homedir(), next)) && existsSync(join(homedir(), former)))
    renameSync(join(homedir(), former), join(homedir(), next))
export const home = resolve(process.env.SLUGS_HOME || join(homedir(), '.slugs'))
// A standalone service can inherit a stale launch ID without owning the desktop IPC channel.
export const desktopRun = process.connected
  ? z.uuid().safeParse(process.env.SLUGS_DESKTOP_RUN).data
  : undefined
export const id = () => randomUUID()
export const digest = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex')
export const secret = () => randomBytes(32).toString('hex')
export function localKey(name: string) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const file = join(home, name)
  try {
    writeFileSync(file, secret(), { mode: 0o600, flag: 'wx' })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
  }
  const value = readFileSync(file, 'utf8').trim()
  if (!/^[0-9a-f]{64}$/.test(value)) throw new Error('Invalid Instance key file')
  return value
}

export class Problem extends Error {
  status: number
  unconfirmed: boolean
  constructor(message: string, status = 400, unconfirmed = false) {
    super(message)
    this.status = status
    this.unconfirmed = unconfirmed
  }
}
// Only for operations known to have stopped before the requested action was sent.
export class NotSent extends Problem {}

export function requireValue<T>(v: T | null | undefined, message = 'Not found', status = 404): T {
  if (v === undefined || v === null) throw new Problem(message, status)
  return v
}
export type Change = { kind: string; chat?: string | null; run?: string | null; data?: unknown }
export class Query {
  client: pg.Pool | PoolClient
  constructor(client: pg.Pool | PoolClient) {
    this.client = client
  }
  async all<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    return (await this.client.query<T>(sql, params)).rows
  }
  async first<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T | undefined> {
    return (await this.all<T>(sql, params))[0]
  }
  async one<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T> {
    return requireValue(await this.first<T>(sql, params))
  }
}
export class Tx extends Query {
  changes: Change[] = []
  emit(kind: string, target: { id?: string; chat?: string | null } = {}, data: unknown = {}) {
    this.changes.push({ kind, run: target.id, chat: target.chat, data })
  }
}
export const connectionString = () => {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('No DATABASE_URL. Run npm start for a local database.')
  return url
}
export function database() {
  const pool = new pg.Pool({ connectionString: connectionString() })
  pool.on('error', () => console.error('Instance database connection interrupted'))
  const query = new Query(pool)
  return Object.assign(query, {
    close: () => pool.end(),
    async tx<T>(work: (tx: Tx) => Promise<T>) {
      const c = await pool.connect()
      try {
        await c.query('begin')
        const tx = new Tx(c)
        const value = await work(tx)
        if (tx.changes.length) {
          // Acquire last so event order equals commit order, even for concurrent model streams.
          await c.query('select pg_advisory_xact_lock(76231,1)')
          await c.query(
            `insert into events(kind,chat,run,data)
             select kind,chat,run,data from jsonb_to_recordset($1) e(kind text,chat text,run text,data jsonb)`,
            [JSON.stringify(tx.changes)],
          )
          await c.query("select pg_notify('slugs','change')")
        }
        await c.query('commit')
        return value
      } catch (error) {
        await c.query('rollback').catch(() => {})
        throw error
      } finally {
        c.release()
      }
    },
  })
}
export type DB = ReturnType<typeof database>
export async function migrate(db: DB) {
  const dir = new URL('./migrations/', import.meta.url)
  await db.tx(async (tx) => {
    await tx.all('select pg_advisory_xact_lock(76231,2)')
    await tx.all(
      'create table if not exists migrations(name text primary key, applied timestamptz not null default now())',
    )
    for (const name of (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort()) {
      if (await tx.first('select 1 from migrations where name=$1', [name])) continue
      await tx.all(await readFile(new URL(name, dir), 'utf8'))
      await tx.all('insert into migrations(name) values($1)', [name])
    }
  })
}

// A dropped notification never loses work. Consumers also rescan their durable cursor.
export function listen(wake: (message: string) => void) {
  let closed = false,
    client: pg.Client | undefined,
    retry: NodeJS.Timeout | undefined
  async function open() {
    const c = new pg.Client({ connectionString: connectionString() })
    client = c
    const lost = () => {
      if (client !== c) return
      client = undefined
      void c.end().catch(() => {})
      if (!closed) retry = setTimeout(open, 1000)
    }
    c.on('error', lost)
      .on('end', lost)
      .on('notification', (e) => wake(e.payload ?? ''))
    try {
      await c.connect()
      await c.query('listen slugs')
      wake('change')
    } catch {
      lost()
    }
  }
  void open()
  return async () => {
    closed = true
    clearTimeout(retry)
    await client?.end()
  }
}
