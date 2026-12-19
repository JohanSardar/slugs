import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import pg from 'pg'
import { unsealWithKey } from '../access/index.ts'
import { database, digest, home, secret, type DB, type Tx } from '../db/index.ts'
import { BackupError, check, file, type Blobs } from './index.ts'

const quote = pg.escapeIdentifier
const migrations = new URL('../db/migrations/', import.meta.url)
const incompatible = 'Use a Rinkie checkout with the original database migrations.'
const embedded = 'Use the running Instance home and its matching PostgreSQL database.'
const readKey = (path: string) => {
  const key = file(path, false, (fd) => readFileSync(fd, 'utf8').trim())
  check(/^[0-9a-f]{64}$/.test(key), embedded)
  return key
}

export async function withInstance<T>(work: (db: DB) => Promise<T>) {
  const root = realpathSync.native(home)
  const directory = join(root, 'postgres')
  const local = lstatSync(directory, { throwIfNoEntry: false })
  check(!local || local.isDirectory(), embedded)
  const discover = !process.env.DATABASE_URL
  if (discover) {
    check(local, embedded)
    // Read the running server's data directory and port, never guess a service port.
    check(
      lstatSync(join(directory, 'postmaster.pid'), { throwIfNoEntry: false })?.isFile(),
      embedded,
    )
    const pid = file(join(directory, 'postmaster.pid'), false, (fd) =>
      readFileSync(fd, 'utf8').split('\n'),
    )
    check(realpathSync.native(pid[1]) === directory && /^\d+$/.test(pid[3]), embedded)
    const key = readKey(join(root, 'postgres.key'))
    process.env.DATABASE_URL = `postgresql://rinkie:${key}@127.0.0.1:${pid[3]}/postgres`
  }
  const db = database()
  try {
    if (local) {
      const row = await db.one(
        "select current_setting('data_directory') as directory, current_database() as name",
      )
      check(row.name === 'postgres' && realpathSync.native(row.directory) === directory, embedded)
    }
    return await work(db)
  } finally {
    if (discover) delete process.env.DATABASE_URL
    await db.close()
  }
}

type Table = { name: string; columns: string[]; types: string[] }
type Sequence = { name: string; value: string; called: boolean }
export type DatabaseImage = {
  migrations: { name: string; hash: string }[]
  tables: Table[]
  sequences: Sequence[]
}

const schema = `select c.relname::text as name,
  array_agg(a.attname::text order by a.attnum) as columns,
  array_agg(format_type(a.atttypid, a.atttypmod) order by a.attnum) as types
  from pg_class c join pg_attribute a on c.oid=a.attrelid
  where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and not c.relispartition
    and a.attnum>0 and not a.attisdropped and a.attgenerated=''
  group by c.relname order by c.relname collate "C"`
const sequences = `select sequencename::text as name from pg_sequences
  where schemaname='public' order by sequencename collate "C"`

function scripts() {
  return new Map(
    readdirSync(migrations)
      .filter((name) => name.endsWith('.sql'))
      .sort()
      .map((name) => [name, readFileSync(new URL(name, migrations), 'utf8')]),
  )
}

export async function describe(tx: Tx): Promise<DatabaseImage> {
  const files = scripts()
  const applied = await tx.all<{ name: string }>(
    'select name from migrations order by name collate "C"',
  )
  check(applied.length, incompatible)
  const tables = await tx.all<Table>(schema)
  for (const name of ['migrations', 'versions', 'rinks'])
    check(
      tables.some((t) => t.name === name),
      incompatible,
    )
  const counters = []
  for (const { name } of await tx.all<{ name: string }>(sequences)) {
    const state = await tx.one<{ value: string; called: boolean }>(
      `select last_value::text as value, is_called as called from ${quote(name)}`,
    )
    counters.push({ name, ...state })
  }
  return {
    tables,
    sequences: counters,
    migrations: applied.map(({ name }) => {
      const sql = files.get(name)
      check(sql, incompatible)
      return { name, hash: digest(sql) }
    }),
  }
}

type Batch = (string | null)[][]

// PostgreSQL's own text I/O preserves array quoting, NULL, JSON numbers, bigint
// identities and microsecond timestamps. Fetch in batches so history can grow.
export async function dump(
  tx: Tx,
  image: DatabaseImage,
  put: (value: unknown) => void,
  signal?: AbortSignal,
) {
  for (const { name, columns } of image.tables) {
    const fields = columns.map((c) => quote(c) + '::text').join(',')
    await tx.all(
      `declare backup_rows no scroll cursor for select array[${fields}] as fields from ${quote(name)}`,
    )
    for (;;) {
      signal?.throwIfAborted()
      const batch = await tx.all<{ fields: Batch[number] }>('fetch forward 128 from backup_rows')
      if (!batch.length) break
      put(batch.map((r) => r.fields))
    }
    await tx.all('close backup_rows')
    put(null)
  }
}

export async function rows(
  image: DatabaseImage,
  get: () => unknown,
  expected: Blobs,
  client?: pg.Client,
) {
  const blobs = new Map<string, number>()
  const applied = new Set<string>()
  let count = 0
  for (const { name, columns, types } of image.tables) {
    const fields = types.map((type, i) => `(item->>${i})::${type}`).join(',')
    for (;;) {
      const batch = get() as Batch | null
      if (batch === null) break
      check(Array.isArray(batch) && batch.length)
      for (const record of batch) {
        check(
          Array.isArray(record) &&
            record.length === columns.length &&
            record.every((v) => v === null || typeof v === 'string'),
        )
        if (name === 'versions') {
          const hash = record[columns.indexOf('hash')]
          const bytes = Number(record[columns.indexOf('bytes')])
          check(hash && expected.get(hash) === bytes)
          blobs.set(hash, bytes)
        }
        if (name === 'migrations') applied.add(String(record[columns.indexOf('name')]))
      }
      count += batch.length
      // Only types from the freshly migrated and checked schema reach this query.
      if (client)
        await client.query(
          `insert into ${quote(name)} (${columns.map(quote).join(',')})
        overriding system value select ${fields} from json_array_elements($1::json) item`,
          [JSON.stringify(batch)],
        )
    }
  }
  check(
    blobs.size === expected.size &&
      isDeepStrictEqual(applied, new Set(image.migrations.map((m) => m.name))),
  )
  return count
}

async function load(client: pg.Client, image: DatabaseImage, restoreRows: () => Promise<number>) {
  await client.query('set local search_path=public')
  await client.query('select pg_advisory_xact_lock(76231,2)')
  const used =
    await client.query(`select 1 from pg_class c join pg_namespace n on c.relnamespace=n.oid
    where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
    union all select 1 from pg_proc where pronamespace='public'::regnamespace limit 1`)
  check(!used.rowCount, 'Restore requires an empty, dedicated PostgreSQL database.')
  const files = scripts()
  await client.query(
    'create table migrations(name text primary key, applied timestamptz not null default now())',
  )
  for (const { name, hash } of image.migrations) {
    const sql = files.get(name)
    check(sql && digest(sql) === hash, incompatible)
    await client.query(sql)
  }
  const current = (await client.query<Table>(schema)).rows
  const counters = (await client.query<{ name: string }>(sequences)).rows.map((s) => s.name)
  check(
    isDeepStrictEqual(current, image.tables) &&
      isDeepStrictEqual(
        counters,
        image.sequences.map((s) => s.name),
      ),
    incompatible,
  )
  // Check every foreign key, including self-replies, after all batches are loaded.
  const foreign = (
    await client.query<{
      relation: string
      name: string
    }>(`select conrelid::regclass::text as relation, conname as name
    from pg_constraint where connamespace='public'::regnamespace and contype='f' and not condeferrable`)
  ).rows
  const alter = async (mode: string) => {
    for (const fk of foreign)
      await client.query(`alter table ${fk.relation} alter constraint ${quote(fk.name)} ${mode}`)
  }
  await alter('deferrable')
  await client.query('set constraints all deferred')
  const count = await restoreRows()
  await client.query('set constraints all immediate')
  await alter('not deferrable')
  for (const { name, value, called } of image.sequences)
    await client.query('select setval($1::regclass,$2,$3)', [quote(name), value, called])
  return count
}

// Report only what can be established offline. Never resolve secret references,
// refresh tokens, read the current Instance key or create a missing vault.
async function accountIssues(client: pg.Client, stage: string, image: DatabaseImage) {
  const path = join(stage, 'vault.key')
  const hex =
    process.env.RINKIE_VAULT_KEY ??
    (lstatSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, 'utf8').trim() : '')
  const key = /^[a-f0-9]{64}$/i.test(hex) ? Buffer.from(hex, 'hex') : undefined
  const issues: { type: string; name: string; action: string }[] = []
  for (const { name: table, columns } of image.tables) {
    if (table !== 'connections' && table !== 'machines') continue
    const type = table === 'machines' ? 'Machine' : 'Connection'
    // The first releases predate OAuth expiry and refresh credentials.
    const auth = columns.includes('refresh') ? ',kind,refresh,expires' : ''
    const selection = columns.includes('desktop_folder') ? ',desktop_folder as folder' : ''
    const { rows } = await client.query(
      `select id,name,encrypted${auth}${selection} from ${quote(table)} order by name`,
    )
    for (const { id, name, encrypted, kind, refresh, expires, folder } of rows) {
      if (folder) {
        // Only the selection survives. A listener credential cannot be reused after recovery.
        try {
          if (!key) throw Error()
          unsealWithKey(folder, id + ':folder', key)
        } catch {
          issues.push({
            type,
            name,
            action:
              'Supply the original vault key to resume sharing this folder with its saved grants.',
          })
        }
        continue
      }
      if (expires && +expires <= Date.now() && (!refresh || kind === 'mcp')) {
        issues.push({
          type,
          name,
          action: 'Sign-in expired without a usable refresh credential. Reconnect.',
        })
        continue
      }
      if (!encrypted && !refresh) continue
      try {
        if (!key) throw Error()
        if (encrypted) unsealWithKey(encrypted, id, key)
        if (refresh) unsealWithKey(refresh, id + ':refresh', key)
      } catch {
        issues.push({
          type,
          name,
          action: 'Cannot open a saved credential. Supply the original vault key or reconnect.',
        })
      }
    }
  }
  return issues
}

export async function restoreDatabase(
  stage: string,
  external: boolean,
  image: DatabaseImage,
  restoreRows: (client: pg.Client) => Promise<number>,
  publish: () => void,
) {
  let client: pg.Client
  let stop: (() => Promise<void>) | undefined
  if (external) {
    const connectionString = process.env.RINKIE_RESTORE_DATABASE_URL
    const url = connectionString && URL.parse(connectionString)
    check(
      connectionString &&
        url &&
        ['postgres:', 'postgresql:'].includes(url.protocol) &&
        (url.hostname || url.searchParams.get('host')) &&
        url.pathname.length > 1,
      'Set RINKIE_RESTORE_DATABASE_URL to a new, empty database with an explicit host and database name.',
    )
    client = new pg.Client({ connectionString })
  } else {
    const { default: EmbeddedPostgres } = await import('embedded-postgres')
    const key = join(stage, 'postgres.key')
    if (!lstatSync(key, { throwIfNoEntry: false }))
      writeFileSync(key, secret(), { flag: 'wx', mode: 0o600 })
    const password = readKey(key)
    const socket = mkdtempSync(join(tmpdir(), 'rk-pg-'))
    const server = new EmbeddedPostgres({
      user: 'rinkie',
      databaseDir: join(stage, 'postgres'),
      password,
      authMethod: 'scram-sha-256',
      postgresFlags: ['-h', '', '-k', socket],
      autoRehydrateSymlinks: true,
      onLog: () => {},
      onError: () => {},
    })
    try {
      await server.initialise()
      await server.start()
      client = server.getPgClient('postgres', socket)
    } catch (error) {
      rmSync(socket, { recursive: true, force: true })
      throw error
    }
    stop = async () => {
      await server.stop()
      rmSync(socket, { recursive: true, force: true })
    }
  }
  client.on('error', () => {})
  try {
    await client.connect()
    await client.query('begin')
    const rows = await load(client, image, () => restoreRows(client))
    const report = { rows, accountIssues: await accountIssues(client, stage, image) }
    // A conflicting destination rolls back an external database too.
    if (external) publish()
    try {
      await client.query('commit')
    } catch (error) {
      if (external)
        throw new BackupError(
          'The new home is present but database commit was not confirmed. Check both destinations before starting Rinkie.',
        )
      throw error
    }
    return report
  } finally {
    await client.end().finally(stop)
  }
}
