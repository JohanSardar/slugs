import { constants, lstatSync, mkdtempSync, readSync, rmSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setImmediate as yieldIO } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { home, type Tx } from '../db/index.ts'
import {
  block,
  check,
  frames,
  inventoryFiles,
  newPath,
  outside,
  publishDirectory,
  readFiles,
  recover,
  writeFiles,
  type Blobs,
} from './index.ts'
import {
  describe,
  dump,
  restoreDatabase,
  rows,
  withInstance,
  type DatabaseImage,
} from './database.ts'
import {
  insertRink,
  libraryDirectory,
  ownRink,
  preview,
  selectRink,
  type RinkCopy,
  type Selection,
} from './rink.ts'

const magic = Buffer.from('RINKIE02')
type Header = { created: string } & (
  | { kind: 'instance'; database: DatabaseImage; objects: [string, number][]; automatic?: string }
  | { kind: 'rink'; data: RinkCopy }
)
type Request = { rink: string; selection: Selection }
type Action =
  | { action: 'verify' }
  | { action: 'restore'; destination: string; external: boolean }
  | { action: 'import'; selection: Selection; routines: 'disabled' | 'preserve'; preview: boolean }

function encode(put: (data: Buffer) => void, value: unknown) {
  const data = Buffer.from(JSON.stringify(value))
  // A short block terminates a record, even when the length is an exact multiple.
  for (let i = 0; i <= data.length; i += block) put(data.subarray(i, i + block))
}

function decode(get: () => Buffer) {
  const chunks: Buffer[] = []
  do chunks.push(get())
  while (chunks.at(-1)!.length === block)
  return JSON.parse(Buffer.concat(chunks).toString())
}

function objects(header: Header): Blobs {
  if (header.kind === 'instance') return new Map(header.objects)
  return new Map(header.data.versions.map((v) => [v.hash, v.bytes]))
}

function inventory(root: string) {
  // Only the server's actual transient sockets are skipped. A regular file with a
  // similar name is still part of the home.
  return inventoryFiles(root, (name) => {
    if (name === 'postgres') return true
    if (name === 'library') {
      check(lstatSync(join(root, name)).isDirectory(), 'Unsafe Library directory.')
      return true
    }
    if (!/^\.s\.PGSQL\.\d+(\.lock)?$/.test(name)) return false
    const socket = join(root, name.replace(/\.lock$/, ''))
    return !!lstatSync(socket, { throwIfNoEntry: false })?.isSocket()
  })
}

async function collect(
  root: string,
  before: ReturnType<typeof inventory>,
  put: (data: Buffer) => void,
  blobs: Blobs,
) {
  const entries: Parameters<typeof writeFiles>[1] = new Map(before)
  let stage: string | undefined
  try {
    for (const [name, info] of before) {
      if (!/^models\/[^/]+\.sqlite$/.test(name)) continue
      check(before.has('models/key'), 'Restore the missing model credential key before backup.')
      const { DatabaseSync, backup } = await import('node:sqlite')
      stage ??= mkdtempSync(join(tmpdir(), '.rinkie-sqlite-'))
      const source = join(stage, name.slice('models/'.length))
      const sqlite = new DatabaseSync(join(root, name), { readOnly: true })
      try {
        await backup(sqlite, source)
      } finally {
        sqlite.close()
      }
      // SQLite's backup API includes committed WAL pages and excludes open writes.
      for (const suffix of ['-journal', '-shm', '-wal']) entries.delete(name + suffix)
      entries.set(name, { ...info, source, size: lstatSync(source).size })
    }
    writeFiles(root, entries, put, blobs)
    check(
      isDeepStrictEqual(before, inventory(root)),
      'Instance files changed during the snapshot. Keep credentials and settings stable and retry.',
    )
  } finally {
    if (stage) rmSync(stage, { recursive: true, force: true })
  }
}

async function snapshot<T>(work: (tx: Tx) => Promise<T>) {
  return withInstance(async (db) => {
    // A restored older release may predate Library deletion. Acquire the
    // lock before the first SELECT fixes the snapshot, even after a wait.
    const { queue } = await db.one("select to_regclass('public.file_deletions') as queue")
    return db.tx(async (tx) => {
      await tx.all('set transaction isolation level repeatable read read only')
      if (queue) await tx.all('lock table public.file_deletions in access share mode')
      await tx.all('set local search_path=public')
      await tx.all('set local row_security=off')
      await tx.all("set local datestyle='ISO, YMD'")
      await tx.all('select pg_advisory_xact_lock_shared(76231,2)')
      return work(tx)
    })
  })
}

export function listRinks() {
  return snapshot((tx) =>
    tx.all<{ id: string; name: string }>('select id,name from rinks order by created'),
  )
}

export function previewRink(request: Request) {
  return snapshot(async (tx) => preview(await ownRink(tx, request.rink, request.selection)))
}

// The caller owns a private, unpublished staging file. No plaintext SQL dump.
export async function capture(
  path: string,
  key: string,
  request?: Request,
  automatic?: string,
  signal?: AbortSignal,
) {
  const root = outside(home, dirname(path), key)
  const before = request ? undefined : inventory(root)
  const output = await open(path, 'wx', 0o600)
  try {
    const { put } = frames(output.fd, key, true, magic)
    await snapshot(async (tx) => {
      signal?.throwIfAborted()
      const created = new Date().toISOString()
      const header: Header = request
        ? { kind: 'rink', created, data: await ownRink(tx, request.rink, request.selection) }
        : {
            kind: 'instance',
            created,
            automatic,
            database: await describe(tx),
            objects: (
              await tx.all<{ hash: string; bytes: number }>(
                'select distinct hash,bytes from versions',
              )
            ).map((v) => [v.hash, v.bytes]),
          }
      encode(put, header)
      if (before) await collect(root, before, put, objects(header))
      else writeFiles(root, new Map(), put, objects(header))
      put(Buffer.alloc(0))
      if (header.kind === 'instance')
        await dump(tx, header.database, (value) => encode(put, value), signal)
      put(Buffer.alloc(0))
    })
    await output.sync()
  } finally {
    await output.close()
  }
}

export async function inspect(
  path: string,
  key: string,
  mode: Action = { action: 'verify' },
  signal?: AbortSignal,
) {
  const input = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  let stage: string | undefined
  try {
    check((await input.stat()).isFile(), 'Expected a regular archive file.')
    const signature = Buffer.alloc(magic.length)
    readSync(input.fd, signature, 0, magic.length, 0)
    const target = mode.action === 'restore' ? newPath(mode.destination) : undefined
    if (target && lstatSync(home, { throwIfNoEntry: false })) outside(home, dirname(target))
    if (!signature.equals(magic)) {
      check(
        mode.action === 'verify' || (mode.action === 'restore' && !mode.external),
        'Stopped-home archives restore only into a new embedded Instance home.',
      )
      return { kind: 'physical', files: recover(path, key, target) }
    }
    const { get } = frames(input.fd, key, false, magic)
    const header = decode(get) as Header
    check(header.kind === 'instance' || header.kind === 'rink')
    if (mode.action === 'restore')
      check(header.kind === 'instance', 'Use import-rink for an independent Rink copy.')
    if (mode.action === 'import')
      check(header.kind === 'rink', 'Use restore for a full Instance archive.')
    if (target) stage = mkdtempSync(join(dirname(target), '.rinkie-restore-'))
    const expected = objects(header)
    if (mode.action === 'import' && header.kind === 'rink') {
      selectRink(header.data, mode.selection, mode.routines)
      if (!mode.preview) {
        outside(home, key, path)
        // Keep temporary files out of other live snapshots and only extract
        // the selected blobs. Authenticate all remaining archive bytes too.
        stage = mkdtempSync(join(libraryDirectory(), '.rinkie-import-'))
      }
    }
    const files = readFiles(
      get,
      stage,
      new Map(expected),
      header.kind === 'rink' ? objects(header) : undefined,
    )
    await yieldIO()
    signal?.throwIfAborted()
    const finish = () => check(!get().length && !readSync(input.fd, Buffer.alloc(1)))
    const result = { kind: header.kind, created: header.created, files }
    if (header.kind === 'rink') {
      finish()
      const data = header.data
      const imported = stage
        ? await withInstance((db) => db.tx((tx) => insertRink(tx, data, stage!, signal)))
        : undefined
      return {
        kind: header.kind,
        created: header.created,
        archiveObjects: files,
        ...preview(data),
        ...imported,
      }
    }
    const next = () => {
      signal?.throwIfAborted()
      return decode(get)
    }
    let database: { rows: number } | Awaited<ReturnType<typeof restoreDatabase>>
    if (mode.action === 'restore' && target && stage) {
      const publish = () => {
        signal?.throwIfAborted()
        publishDirectory(stage!, target)
        stage = undefined
      }
      database = await restoreDatabase(
        stage,
        mode.external,
        header.database,
        async (client) => {
          const count = await rows(header.database, next, expected, client)
          finish()
          return count
        },
        publish,
      )
      if (!mode.external) publish()
    } else {
      database = { rows: await rows(header.database, next, expected) }
      finish()
    }
    return {
      ...result,
      ...database,
      migrations: header.database.migrations.length,
      automatic: header.automatic,
    }
  } finally {
    await input.close()
    if (stage) rmSync(stage, { recursive: true, force: true })
  }
}
