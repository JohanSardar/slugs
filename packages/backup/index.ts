import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

export class BackupError extends Error {}

export function check(
  ok: unknown,
  message = 'Invalid or incomplete backup. Check the archive and key.',
): asserts ok {
  if (!ok) throw new BackupError(message)
}

const physical = Buffer.from('RINKIE01')
export const block = 1024 * 1024
const offline = 'Stop the local Instance cleanly and keep it stopped throughout backup.'
const fresh = 'Choose a new path that does not already exist.'

export function file<T>(path: string, write: boolean, work: (fd: number) => T) {
  const fd = openSync(
    path,
    write ? 'wx' : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  )
  try {
    check(fstatSync(fd).isFile(), 'Expected a regular file.')
    const result = work(fd)
    if (write) fsyncSync(fd)
    return result
  } finally {
    closeSync(fd)
  }
}

export function read(fd: number, length: number) {
  const data = Buffer.allocUnsafe(length)
  for (let i = 0; i < length;) {
    const n = readSync(fd, data, i, length - i, null)
    check(n)
    i += n
  }
  return data
}

export function privateFile<T>(path: string, work: (fd: number) => T) {
  return file(path, false, (f) => {
    const info = fstatSync(f)
    check(
      info.uid === process.getuid?.() && !(info.mode & 0o077) && info.nlink === 1,
      'Use a private, owner-only file without links for backup keys and configuration.',
    )
    return work(f)
  })
}

export function recoveryKey(keyPath: string) {
  return privateFile(keyPath, (f) => {
    const info = fstatSync(f)
    const message = 'Use a backup key file containing 64 random hexadecimal characters.'
    check(info.size >= 64 && info.size <= 66, message)
    const hex = readFileSync(f, 'utf8').trim()
    check(/^[a-f\d]{64}$/i.test(hex), message)
    return Buffer.from(hex, 'hex')
  })
}

// A fresh key per archive. Sequential nonces bind each block to its exact position.
export function frames(fd: number, keyPath: string, writing: boolean, magic = physical) {
  const ownerKey = recoveryKey(keyPath)
  if (writing) writeFileSync(fd, magic)
  else check(read(fd, magic.length).equals(magic))
  const salt = writing ? randomBytes(32) : read(fd, 32)
  if (writing) writeFileSync(fd, salt)
  const key = Buffer.from(hkdfSync('sha256', ownerKey, salt, magic, 32))
  let sequence = 0n
  const nonce = () => {
    const iv = Buffer.alloc(12)
    iv.writeBigUInt64BE(sequence++, 4)
    return iv
  }
  return {
    put(data: Buffer) {
      check(data.length <= block)
      const cipher = createCipheriv('aes-256-gcm', key, nonce())
      const body = Buffer.concat([cipher.update(deflateRawSync(data)), cipher.final()])
      const size = Buffer.alloc(4)
      size.writeUInt32BE(body.length)
      writeFileSync(fd, Buffer.concat([size, cipher.getAuthTag(), body]))
    },
    get() {
      const length = read(fd, 4).readUInt32BE()
      check(length <= 2 * block)
      const cipher = createDecipheriv('aes-256-gcm', key, nonce())
      cipher.setAuthTag(read(fd, 16))
      const body = cipher.update(read(fd, length))
      try {
        return inflateRawSync(Buffer.concat([body, cipher.final()]), { maxOutputLength: block })
      } catch {
        throw new BackupError('Authentication failed. Check the archive and key.')
      }
    },
  }
}

function inventory(root: string) {
  const local =
    'Expected a local Instance with embedded PostgreSQL 18 and its original postgres.key.'
  const stat = (name: string) => lstatSync(join(root, name), { throwIfNoEntry: false })
  check(stat('postgres')?.isDirectory(), local)
  check(!stat('postgres/postmaster.pid'), offline)
  check(stat('postgres/global')?.isDirectory(), local)
  const control = stat('postgres/global/pg_control')
  check(
    stat('postgres.key')?.isFile() &&
      stat('postgres/PG_VERSION')?.isFile() &&
      control?.isFile() &&
      control.size === 8192,
    local,
  )
  const text = (name: string) => readFileSync(join(root, name), 'utf8').trim()
  check(text('postgres/PG_VERSION') === '18' && /^[a-f\d]{64}$/.test(text('postgres.key')), local)
  // PostgreSQL 18 catalog/pg_control.h: pg_control_version and DB_SHUTDOWNED.
  const pg = readFileSync(join(root, 'postgres/global/pg_control'))
  check(pg.readUInt32LE(8) === 1800 && pg.readUInt32LE(16) === 1, offline)
  const entries = inventoryFiles(root)
  check(!stat('postgres/postmaster.pid'), offline)
  return entries
}

export function inventoryFiles(root: string, skip?: (name: string) => boolean) {
  const entries = new Map<string, { size: number; execute: number; ino: number; changed: number }>()
  function visit(dir: string) {
    for (const leaf of readdirSync(join(root, dir)).sort()) {
      const name = dir ? dir + '/' + leaf : leaf
      if (skip?.(name)) continue
      const stat = lstatSync(join(root, name))
      check(
        stat.isFile() || stat.isDirectory(),
        'The local home must contain only files and directories.',
      )
      entries.set(name, {
        size: stat.isDirectory() ? -1 : stat.size,
        execute: stat.mode & 0o100,
        ino: stat.ino,
        changed: stat.ctimeMs,
      })
      if (stat.isDirectory()) visit(name)
    }
  }
  visit('')
  return entries
}

export function outside(home: string, ...paths: string[]) {
  // The native resolver canonicalizes case on case-insensitive macOS volumes too.
  const root = realpathSync.native(home)
  for (const path of paths) {
    const delta = relative(root, realpathSync.native(path))
    check(
      delta === '..' || delta.startsWith('..' + sep) || isAbsolute(delta),
      'Keep the archive, configuration, recovery key and restore destination outside the Instance home.',
    )
  }
  return root
}

export function newPath(path: string) {
  const target = resolve(path)
  check(!lstatSync(target, { throwIfNoEntry: false }), fresh)
  return target
}

export function syncDirectory(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY)
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

// Flush the new directory entry before reporting success or pruning older backups.
export function publishArchive(stage: string, target: string) {
  linkSync(stage, target)
  try {
    syncDirectory(dirname(target))
  } catch {
    throw new BackupError(
      'Archive created but storage could not confirm the write. Verify it before use.',
    )
  }
}

export function publishDirectory(stage: string, target: string) {
  // Reserve the name exclusively. Never let rename replace a pre-existing directory.
  mkdirSync(target, 0o700)
  const reserved = lstatSync(target, { bigint: true })
  try {
    renameSync(stage, target)
  } catch (error) {
    const current = lstatSync(target, { bigint: true, throwIfNoEntry: false })
    if (current?.dev === reserved.dev && current.ino === reserved.ino) rmdirSync(target)
    throw error
  }
}

export function backup(home: string, archive: string, key: string) {
  const parent = realpathSync.native(dirname(archive))
  const root = outside(home, parent, key)
  newPath(archive)
  const entries = inventory(root)
  const stage = mkdtempSync(join(parent, '.rinkie-backup-'))
  const temp = join(stage, 'archive')
  let files = 0
  try {
    file(temp, true, (fd) => {
      const { put } = frames(fd, key, true)
      files = writeFiles(root, entries, put)
      check(
        isDeepStrictEqual(entries, inventory(root)),
        'The Instance changed during backup. ' + offline,
      )
      put(Buffer.alloc(0))
    })
    check(recover(temp, key) === files)
    publishArchive(temp, archive)
    return files
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

export function safeName(name: string, message?: string) {
  const parts = name.split('/')
  check(
    parts.every((p) => p && p !== '.' && p !== '..' && !p.includes('\0') && !p.includes(sep)),
    message,
  )
  return parts
}

export type Blobs = Map<string, number>
type Entries = Map<string, { size: number; execute: number; source?: string }>

export function blobName(hash: string) {
  check(/^[a-f0-9]{64}$/.test(hash), 'Invalid Library content address.')
  return 'library/' + hash.slice(0, 2) + '/' + hash
}

// Include exactly the immutable objects referenced by this database snapshot.
export function writeFiles(
  root: string,
  entries: Entries,
  put: (data: Buffer) => void,
  blobs?: Blobs,
) {
  for (const [hash, size] of blobs ?? []) {
    const name = blobName(hash)
    for (const dir of ['library', dirname(name)]) {
      check(
        lstatSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory(),
        'Missing or unsafe Library directory.',
      )
      entries.set(dir, { size: -1, execute: 0o100 })
    }
    check(
      lstatSync(join(root, name), { throwIfNoEntry: false })?.isFile(),
      'A Library version is missing or linked.',
    )
    entries.set(name, { size, execute: 0 })
  }
  let files = 0
  for (const [name, { size, execute, source }] of entries) {
    put(Buffer.from(JSON.stringify([name, size, execute])))
    if (size < 0) continue
    const hash = blobs && name.startsWith('library/') ? createHash('sha256') : null
    file(source ?? join(root, name), false, (f) => {
      check(fstatSync(f).size === size, 'A file changed size or is damaged.')
      for (let i = 0; i < size; i += block) {
        const bytes = read(f, Math.min(size - i, block))
        hash?.update(bytes)
        put(bytes)
      }
    })
    if (hash) check(name === blobName(hash.digest('hex')), 'A Library version is damaged.')
    files++
  }
  return files
}

export function readFiles(get: () => Buffer, dir?: string, blobs?: Blobs, selected?: Blobs) {
  const seen = new Map<string, number>()
  let files = 0
  for (;;) {
    const metadata = get()
    if (!metadata.length) break
    const [name, size, execute] = JSON.parse(metadata.toString())
    check(
      typeof name === 'string' &&
        Number.isSafeInteger(size) &&
        size >= -1 &&
        (execute === 0 || execute === 0o100),
    )
    const parts = safeName(name)
    check(!seen.has(name) && (parts.length === 1 || seen.get(parts.slice(0, -1).join('/')) === -1))
    seen.set(name, size)
    const library = parts[0] === 'library'
    if (blobs) {
      check(parts[0] !== 'postgres' && (!selected || library))
      if (library && size === -1)
        check(parts.length === 1 || (parts.length === 2 && /^[a-f0-9]{2}$/.test(parts[1])))
    }
    if (size === -1) {
      if (dir) mkdirSync(join(dir, name), 0o700)
      continue
    }
    const hash = blobs && library ? createHash('sha256') : undefined
    const consume = (out?: number) => {
      for (let i = 0; i < size; i += block) {
        const bytes = get()
        check(bytes.length === Math.min(block, size - i))
        hash?.update(bytes)
        if (out !== undefined) writeFileSync(out, bytes)
      }
    }
    if (dir && (!selected || selected.has(parts[2])))
      file(join(dir, name), true, (out) => {
        consume(out)
        if (execute) fchmodSync(out, 0o700)
      })
    else consume()
    if (hash && blobs) {
      const value = hash.digest('hex')
      check(blobName(value) === name && blobs.get(value) === size)
      blobs.delete(value)
    }
    files++
  }
  if (blobs) check(blobs.size === 0)
  else check(seen.has('postgres.key') && seen.has('postgres/global/pg_control'))
  return files
}

function unpack(fd: number, key: string, dir?: string) {
  const files = readFiles(frames(fd, key, false).get, dir)
  check(readSync(fd, Buffer.alloc(1)) === 0)
  return files
}

export function recover(archive: string, key: string, destination?: string) {
  return file(archive, false, (fd) => {
    if (destination === undefined) return unpack(fd, key)
    const target = newPath(destination)
    const stage = mkdtempSync(join(dirname(target), '.rinkie-restore-'))
    try {
      const files = unpack(fd, key, stage)
      publishDirectory(stage, target)
      return files
    } catch (error) {
      rmSync(stage, { recursive: true, force: true })
      throw error
    }
  })
}
