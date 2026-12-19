import { digest, home, id, Problem } from '../db/index.ts'
import type { Query, Tx } from '../db/index.ts'
import { lstat, mkdir, open, readFile, rename, rm, unlink } from 'node:fs/promises'
import { isText, kindOf } from './kinds.ts'
import { dirname, join } from 'node:path'

export type FileRef = { file: string; version: number }
export type Scope = { slug: string; chat: string }
export type FileRow = {
  file: string
  version: number
  name: string
  mime: string
  hash: string
  bytes: number
  pinned: boolean
  folder: string
  chat: string
  slug: string
  created: string
  run: string | null
  revision: number | null
}

// Content-addressed blobs: <home>/library/<first two hex>/<sha256>. Rows only point at them.
const objects = join(home, 'library')
const objectPath = (hash: string) => join(objects, hash.slice(0, 2), hash)

async function syncDir(dir: string) {
  const handle = await open(dir, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

// The same lock as INSERT, taken before inspecting or publishing a blob.
// An import already inserts its versions before installing the objects.
async function store(tx: Tx, bytes: Uint8Array) {
  await tx.all('lock table versions in row exclusive mode')
  const hash = digest(bytes)
  const path = objectPath(hash)
  try {
    if (digest(await readFile(path)) === hash) return hash
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const dir = dirname(path)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const temp = join(dir, `.${id()}.tmp`)
  try {
    const handle = await open(temp, 'wx', 0o600)
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
  await syncDir(dir)
  await syncDir(objects)
  return hash
}

// Called only for committed deletion requests, under the versions write lock.
export async function unlinkObject(hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid Library content address')
  const path = objectPath(hash)
  const dir = dirname(path)
  try {
    for (const folder of [objects, dir])
      if (!(await lstat(folder)).isDirectory()) throw new Error('Unsafe Library directory')
    await unlink(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    await syncDir(dir)
  } catch (error) {
    // A crash after unlink or a logical restore can leave only the queue entry.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

const controls = /[\u0000-\u001f\u007f]/
function text(value: string, label: string, empty = false) {
  if (typeof value !== 'string' || controls.test(value) || (!empty && !value.trim()))
    throw new Problem(`Invalid ${label}`)
  return value
}
const token = "[!#$%&'*+.^_`|~0-9A-Za-z-]+"
const mimeSyntax = new RegExp(`^${token}/${token}(\\s*;\\s*${token}=(${token}|"[^"\\\\]*"))*$`)
function mimeType(value: string) {
  const mime = text(value, 'MIME type').trim()
  if (!mimeSyntax.test(mime)) throw new Problem('Invalid MIME type')
  const split = mime.indexOf(';')
  return split < 0 ? mime.toLowerCase() : mime.slice(0, split).toLowerCase() + mime.slice(split)
}

// Headers for serving a version. Always a download, never sniffed or run as a page.
export function downloadHeaders(file: { name: string; mime: string }) {
  const fallback = file.name.replace(/[^\x20-\x7e]|["\\%]/g, '_')
  const encoded = encodeURIComponent(file.name).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  )
  return {
    'content-type': file.mime,
    'content-disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'",
  }
}

// Which files a Slug may touch from one conversation. Ordinary chats (main, chat) see the
// Slug's own files from all its ordinary chats plus everything saved in the current chat.
// Temporary, isolated, group and thread chats see exactly the files saved in that chat.
// No scope means the authenticated Owner and sees everything.
async function access(db: Query, scope: Scope | undefined, at: number, lock = false) {
  if (!scope) return { sql: 'true', params: [] as unknown[] }
  const chat = await db.first<{ kind: string; members: string[]; temporary: boolean }>(
    'select kind, members, temporary from chats where id=$1' + (lock ? ' for share' : ''),
    [scope.chat],
  )
  if (!chat) throw new Problem('Conversation not found', 404)
  if (!chat.members.includes(scope.slug)) throw new Problem('Slug is not in this conversation', 403)
  if (chat.temporary || (chat.kind !== 'main' && chat.kind !== 'chat'))
    return { sql: `f.chat=$${at}`, params: [scope.chat] as unknown[] }
  return {
    sql: `(f.chat=$${at} or (f.slug=$${at + 1} and c.kind in ('main','chat') and not c.temporary))`,
    params: [scope.chat, scope.slug] as unknown[],
  }
}

async function checkRun(tx: Tx, slug: string, run?: string) {
  if (!run) return
  const row = await tx.first<{ slug: string }>('select slug from runs where id=$1', [run])
  if (row?.slug !== slug) throw new Problem('Run does not belong to this Slug', 403)
}

// Serializes writers per file; a stale base is a conflict, never a silent overwrite.
async function lockLatest(tx: Tx, base: FileRef, scope: Scope | undefined) {
  const where = await access(tx, scope, 2)
  const file = await tx.first<{ chat: string; name: string }>(
    `select f.chat, f.name from files f join chats c on c.id=f.chat
     where f.id=$1 and ${where.sql} for update of f`,
    [base.file, ...where.params],
  )
  if (!file) throw new Problem('File not found', 404)
  const { latest } = await tx.one<{ latest: number }>(
    'select max(version) latest from versions where file=$1',
    [base.file],
  )
  if (latest !== base.version)
    throw new Problem(`File changed: version ${latest} is the latest, not ${base.version}`, 409)
  return { ...file, next: latest + 1 }
}

/** Saves a new file, or with base a new version of an existing file the Slug can access. */
export async function saveFile(
  tx: Tx,
  input: {
    slug: string
    chat: string
    name: string | null
    mime: string
    bytes: Uint8Array
    upload?: string
    folder?: string
    run?: string
    revision?: number
    base?: FileRef
  },
): Promise<FileRef> {
  // A content-only edit leaves the name chosen on another device intact.
  const name =
    input.upload && input.base && input.name === null ? null : text(input.name ?? '', 'file name')
  const mime = mimeType(input.mime)
  if (!(input.bytes instanceof Uint8Array)) throw new Problem('Invalid file contents')
  const scope = { slug: input.slug, chat: input.chat }
  await access(tx, scope, 1)
  await checkRun(tx, input.slug, input.run)
  const folder = text(input.folder ?? '', 'folder', true)
  let metadata: string | undefined
  if (input.upload) {
    // Compare the original request, even if the file has since been renamed or advanced.
    metadata = digest(
      JSON.stringify([
        input.slug,
        input.chat,
        name,
        input.mime,
        input.folder,
        input.base?.file,
        input.base?.version,
      ]),
    )
    await tx.all('select pg_advisory_xact_lock(hashtextextended($1,4))', [input.upload])
    const prior = await tx.first<FileRef & { hash: string; upload_metadata: string }>(
      'select file,version,hash,upload_metadata from versions where upload_id=$1',
      [input.upload],
    )
    if (prior) {
      if (prior.upload_metadata !== metadata || prior.hash !== digest(input.bytes))
        throw new Problem('This upload ID was already used for different contents or details.', 409)
      const { file, version } = prior
      await readFileVersion(tx, prior, scope, true)
      return { file, version }
    }
    if (
      await tx.first('select from deleted_uploads where fingerprint=sha256(uuid_send($1::uuid))', [
        input.upload,
      ])
    )
      throw new Problem('This upload was deleted. Start a new upload to save another copy.', 409)
  }
  let ref: FileRef, chat: string
  // Check the base under its lock before writing bytes, so a conflict leaves no blob behind.
  if (input.base) {
    if (input.folder !== undefined) throw new Problem('Choose a folder when creating a file.')
    const file = await lockLatest(tx, input.base, scope)
    ref = { file: input.base.file, version: file.next }
    chat = file.chat
    if (name !== null && file.name !== name)
      await tx.all('update files set name=$2 where id=$1', [ref.file, name])
  } else {
    ref = { file: id(), version: 1 }
    chat = input.chat
    await tx.all('insert into files(id,slug,chat,name,folder) values($1,$2,$3,$4,$5)', [
      ref.file,
      input.slug,
      chat,
      name,
      folder,
    ])
  }
  const hash = await store(tx, input.bytes)
  await tx.all(
    `insert into versions(file,version,hash,bytes,mime,run,revision,upload_id,upload_metadata)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      ref.file,
      ref.version,
      hash,
      input.bytes.length,
      mime,
      input.run ?? null,
      input.revision ?? null,
      input.upload,
      metadata,
    ],
  )
  tx.emit('file', { id: input.run, chat }, ref)
  return ref
}

/** Restores an earlier version by saving its contents as a new latest version. */
export async function restoreVersion(
  tx: Tx,
  ref: FileRef,
  base: FileRef,
  by?: Scope & { run?: string; revision?: number },
): Promise<FileRef> {
  if (ref.file !== base.file) throw new Problem('Restore needs a version of the same file')
  const scope = by && { slug: by.slug, chat: by.chat }
  if (by) await checkRun(tx, by.slug, by.run)
  const file = await lockLatest(tx, base, scope)
  const copied = await tx.first(
    `insert into versions(file,version,hash,bytes,mime,run,revision)
     select file,$3,hash,bytes,mime,$4,$5 from versions where file=$1 and version=$2 returning 1`,
    [ref.file, ref.version, file.next, by?.run ?? null, by?.revision ?? null],
  )
  if (!copied) throw new Problem('Version not found', 404)
  const next = { file: ref.file, version: file.next }
  tx.emit('file', { id: by?.run, chat: file.chat }, next)
  return next
}

// Approval previews can check the exact source and scope without loading file contents.
export async function fileVersionInfo(db: Query, ref: FileRef, scope?: Scope, lock = false) {
  if (!Number.isSafeInteger(ref.version)) throw new Problem('File not found', 404)
  const where = await access(db, scope, 3, lock)
  const row = await db.first<{ name: string; mime: string; hash: string; bytes: number }>(
    `select f.name, v.mime, v.hash, v.bytes from versions v
     join files f on f.id=v.file join chats c on c.id=f.chat
     where v.file=$1 and v.version=$2::bigint and ${where.sql}${lock ? ' for share of f,c,v' : ''}`,
    [ref.file, ref.version, ...where.params],
  )
  if (!row) throw new Problem('File not found', 404)
  return row
}

export async function readFileVersion(
  db: Query,
  ref: FileRef,
  scope?: Scope,
  lock = false,
): Promise<{ bytes: Uint8Array; name: string; mime: string }> {
  const row = await fileVersionInfo(db, ref, scope, lock)
  return { bytes: await verifiedBytes(row), name: row.name, mime: row.mime }
}

async function verifiedBytes(row: { hash: string; bytes: number }, signal?: AbortSignal) {
  let bytes: Uint8Array
  try {
    bytes = await readFile(objectPath(row.hash), { signal })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      throw new Problem('Stored file is missing', 500)
    throw error
  }
  if (bytes.length !== row.bytes || digest(bytes) !== row.hash)
    throw new Problem('Stored file is damaged', 500)
  return bytes
}

/** Every version the scope can access, one row per version, oldest file first. */
export async function listFiles(db: Query, scope?: Scope): Promise<FileRow[]> {
  const where = await access(db, scope, 1)
  const rows = await db.all<Omit<FileRow, 'created'> & { created: Date }>(
    `select v.file, v.version, f.name, v.mime, v.hash, v.bytes, f.pinned, f.folder, f.chat, f.slug,
            v.created, v.run, v.revision
     from versions v join files f on f.id=v.file join chats c on c.id=f.chat
     where ${where.sql} order by f.created, v.file, v.version`,
    where.params,
  )
  return rows.map((row) => ({ ...row, created: row.created.toISOString() }))
}

/** Owner-level metadata change for every version of a file. Last write wins. */
export async function updateFile(
  tx: Tx,
  file: string,
  changes: { name?: string; folder?: string; pinned?: boolean },
) {
  if (changes.name !== undefined) text(changes.name, 'file name')
  if (changes.folder !== undefined) text(changes.folder, 'folder', true)
  if (changes.pinned !== undefined && typeof changes.pinned !== 'boolean')
    throw new Problem('Invalid pinned value')
  const row = await tx.first<{
    file: string
    chat: string
    name: string
    folder: string
    pinned: boolean
  }>(
    `update files set name=coalesce($2,name), folder=coalesce($3,folder), pinned=coalesce($4,pinned)
     where id=$1 returning id file, chat, name, folder, pinned`,
    [file, changes.name ?? null, changes.folder ?? null, changes.pinned ?? null],
  )
  if (!row) throw new Problem('File not found', 404)
  tx.emit('file', { chat: row.chat }, { file })
  return row
}

// Search one verified object at a time. Only the matching query terms leave the Instance.
export async function searchContents(
  db: Query,
  query: string,
  signal: AbortSignal,
  scope?: Scope,
  mode: 'terms' | 'literal' = 'terms',
) {
  const terms =
    mode === 'literal' && query
      ? [query.toLowerCase()]
      : [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))]
  const matches: (FileRef & { terms: string[] })[] = []
  const unavailable: FileRef[] = []
  if (terms.length) {
    for (const row of await listFiles(db, scope)) {
      signal.throwIfAborted()
      if (!isText(kindOf(row))) continue
      const { file, version } = row
      try {
        const content = new TextDecoder().decode(await verifiedBytes(row, signal)).toLowerCase()
        const found = terms.filter((term) => content.includes(term))
        if (found.length) matches.push({ file, version, terms: found })
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof Problem)) throw error
        unavailable.push({ file, version })
      }
    }
  }
  return { matches, unavailable }
}

// Paired owner action. Recheck the audience under lock before creating an independent file.
export async function copyVersion(tx: Tx, source: FileRef, target: Scope & { members: string[] }) {
  const chat = await tx.first<{ members: string[] }>(
    'select members from chats where id=$1 for share',
    [target.chat],
  )
  if (!chat) throw new Problem('Conversation not found', 404)
  if (
    chat.members.length !== target.members.length ||
    chat.members.some((id) => !target.members.includes(id))
  )
    throw new Problem('Conversation members changed. Check the audience and try again.', 409)
  const data = await readFileVersion(tx, source, undefined, true)
  return saveFile(tx, { chat: target.chat, slug: target.slug, ...data })
}
