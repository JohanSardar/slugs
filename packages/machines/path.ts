import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'

const NOFOLLOW = constants.O_NOFOLLOW ?? 0

export class PathAccessError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'PathAccessError'
    this.status = status
  }
}

export type DirEntry = {
  name: string
  directory: boolean
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  )
}

function isInsideRoot(candidateReal: string, rootReal: string): boolean {
  if (candidateReal === rootReal) return true
  const prefix = rootReal.endsWith(sep) ? rootReal : rootReal + sep
  return candidateReal.startsWith(prefix)
}

/** Validate and canonicalize the owner-selected root folder. Rejects direct symlinks and non-directories. */
export async function resolveRootFolder(folder: string): Promise<string> {
  if (typeof folder !== 'string' || folder.trim().length === 0 || folder.includes('\0')) {
    throw new PathAccessError(400, 'Invalid folder path')
  }
  const absolute = resolve(folder)
  let info
  try {
    info = await lstat(absolute)
  } catch (error) {
    if (isErrno(error, 'ENOENT')) {
      throw new PathAccessError(404, 'Selected folder does not exist')
    }
    throw new PathAccessError(400, 'Selected folder is not accessible')
  }
  if (info.isSymbolicLink()) {
    throw new PathAccessError(403, 'Selected folder must not be a symbolic link')
  }
  if (!info.isDirectory()) {
    throw new PathAccessError(400, 'Selected folder is not a directory')
  }
  const canonical = await realpath(absolute)
  const canonicalStat = await lstat(canonical)
  if (!canonicalStat.isDirectory()) {
    throw new PathAccessError(400, 'Selected folder is not a directory')
  }
  return canonical
}

/**
 * Parse a client-supplied relative path into safe single-component segments.
 * Rejects absolute paths, drive prefixes, backslashes, NUL bytes, and `.` / `..` segments.
 */
export function parseRelativePath(rawPath: string, allowRoot: boolean): string[] {
  if (typeof rawPath !== 'string') {
    throw new PathAccessError(400, 'Path must be a string')
  }
  if (rawPath.includes('\0') || rawPath.includes('\\')) {
    throw new PathAccessError(400, 'Path contains forbidden characters')
  }
  if (rawPath.startsWith('/')) {
    throw new PathAccessError(400, 'Absolute paths are not allowed')
  }
  if (process.platform === 'win32' && /^[A-Za-z]:/.test(rawPath)) {
    throw new PathAccessError(400, 'Absolute paths are not allowed')
  }

  if (rawPath === '' || rawPath === '.') {
    if (!allowRoot) {
      throw new PathAccessError(400, 'File path is required')
    }
    return []
  }

  const trimmed = allowRoot && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath
  if (trimmed === '') {
    throw new PathAccessError(400, 'Invalid path')
  }

  const segments = trimmed.split('/')
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new PathAccessError(400, 'Path traversal or empty segments are not allowed')
    }
  }
  return segments
}

async function assertRealInside(candidate: string, rootReal: string): Promise<string> {
  const real = await realpath(candidate)
  if (!isInsideRoot(real, rootReal)) {
    throw new PathAccessError(403, 'Path escapes selected folder')
  }
  return real
}

async function walkExistingDir(rootReal: string, segments: string[]): Promise<string> {
  let current = rootReal
  for (const segment of segments) {
    current = join(current, segment)
    let info
    try {
      info = await lstat(current)
    } catch (error) {
      if (isErrno(error, 'ENOENT')) {
        throw new PathAccessError(404, 'Not found')
      }
      if (isErrno(error, 'ENOTDIR') || isErrno(error, 'ENAMETOOLONG') || isErrno(error, 'EINVAL')) {
        throw new PathAccessError(400, 'Invalid path')
      }
      if (isErrno(error, 'EACCES') || isErrno(error, 'EPERM')) {
        throw new PathAccessError(403, 'Permission denied')
      }
      throw new PathAccessError(500, 'Filesystem error')
    }
    if (info.isSymbolicLink()) {
      throw new PathAccessError(403, 'Symbolic links are not allowed')
    }
    if (!info.isDirectory()) {
      throw new PathAccessError(400, 'Path is not a directory')
    }
    await assertRealInside(current, rootReal)
  }
  return assertRealInside(current, rootReal)
}

async function ensureParentDirs(rootReal: string, parentSegments: string[]): Promise<string> {
  let current = rootReal
  for (const segment of parentSegments) {
    current = join(current, segment)
    let info
    try {
      info = await lstat(current)
    } catch (error) {
      if (isErrno(error, 'ENOENT')) {
        try {
          await mkdir(current)
        } catch (mkdirError) {
          if (isErrno(mkdirError, 'ENAMETOOLONG') || isErrno(mkdirError, 'EINVAL')) {
            throw new PathAccessError(400, 'Invalid path')
          }
          if (isErrno(mkdirError, 'EACCES') || isErrno(mkdirError, 'EPERM')) {
            throw new PathAccessError(403, 'Permission denied')
          }
          if (!isErrno(mkdirError, 'EEXIST')) {
            throw new PathAccessError(500, 'Unable to create directory')
          }
        }
        info = await lstat(current)
      } else if (isErrno(error, 'ENOTDIR')) {
        throw new PathAccessError(409, 'Parent path is not a directory')
      } else if (isErrno(error, 'ENAMETOOLONG') || isErrno(error, 'EINVAL')) {
        throw new PathAccessError(400, 'Invalid path')
      } else if (isErrno(error, 'EACCES') || isErrno(error, 'EPERM')) {
        throw new PathAccessError(403, 'Permission denied')
      } else {
        throw new PathAccessError(500, 'Filesystem error')
      }
    }
    if (info.isSymbolicLink()) {
      throw new PathAccessError(403, 'Symbolic links are not allowed')
    }
    if (!info.isDirectory()) {
      throw new PathAccessError(409, 'Parent path is not a directory')
    }
    await assertRealInside(current, rootReal)
  }
  return assertRealInside(current, rootReal)
}

/** List regular files and subdirectories inside a folder-contained directory. Omits symlinks and special files. */
export async function listContainedDir(rootReal: string, rawPath: string): Promise<DirEntry[]> {
  const segments = parseRelativePath(rawPath, true)
  const dirReal = await walkExistingDir(rootReal, segments)
  let dirents
  try {
    dirents = await readdir(dirReal, { withFileTypes: true })
  } catch (error) {
    if (isErrno(error, 'ENOENT')) {
      throw new PathAccessError(404, 'Not found')
    }
    throw new PathAccessError(500, 'Unable to read directory')
  }

  const entries: DirEntry[] = []
  for (const dirent of dirents) {
    if (dirent.isSymbolicLink()) continue
    if (dirent.isDirectory()) {
      entries.push({ name: dirent.name, directory: true })
    } else if (dirent.isFile()) {
      entries.push({ name: dirent.name, directory: false })
    }
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return entries
}

/** Read a regular file inside the selected folder without following symlinks. */
export async function readContainedFile(rootReal: string, rawPath: string): Promise<Uint8Array> {
  const segments = parseRelativePath(rawPath, false)
  const parentReal = await walkExistingDir(rootReal, segments.slice(0, -1))
  const target = join(parentReal, segments[segments.length - 1])

  let info
  try {
    info = await lstat(target)
  } catch (error) {
    if (isErrno(error, 'ENOENT')) {
      throw new PathAccessError(404, 'Not found')
    }
    if (isErrno(error, 'ENAMETOOLONG') || isErrno(error, 'EINVAL')) {
      throw new PathAccessError(400, 'Invalid path')
    }
    if (isErrno(error, 'EACCES') || isErrno(error, 'EPERM')) {
      throw new PathAccessError(403, 'Permission denied')
    }
    throw new PathAccessError(500, 'Filesystem error')
  }
  if (info.isSymbolicLink()) {
    throw new PathAccessError(403, 'Symbolic links are not allowed')
  }
  if (!info.isFile()) {
    throw new PathAccessError(400, 'Path is not a regular file')
  }
  await assertRealInside(target, rootReal)

  let handle
  try {
    handle = await open(target, constants.O_RDONLY | NOFOLLOW)
  } catch (error) {
    if (isErrno(error, 'ELOOP')) {
      throw new PathAccessError(403, 'Symbolic links are not allowed')
    }
    if (isErrno(error, 'ENOENT')) {
      throw new PathAccessError(404, 'Not found')
    }
    if (isErrno(error, 'EISDIR')) {
      throw new PathAccessError(400, 'Path is not a regular file')
    }
    throw new PathAccessError(500, 'Unable to open file')
  }

  try {
    const fdStat = await handle.stat()
    if (!fdStat.isFile()) {
      throw new PathAccessError(400, 'Path is not a regular file')
    }
    const buf = await handle.readFile()
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  } finally {
    await handle.close()
  }
}

/** Write a regular file inside the selected folder without following symlinks. Creates missing parent dirs inside root. */
export async function writeContainedFile(
  rootReal: string,
  rawPath: string,
  bytes: Uint8Array,
): Promise<void> {
  const segments = parseRelativePath(rawPath, false)
  const parentReal = await ensureParentDirs(rootReal, segments.slice(0, -1))
  const target = join(parentReal, segments[segments.length - 1])

  let existing
  try {
    existing = await lstat(target)
  } catch (error) {
    if (isErrno(error, 'ENAMETOOLONG') || isErrno(error, 'EINVAL')) {
      throw new PathAccessError(400, 'Invalid path')
    }
    if (isErrno(error, 'EACCES') || isErrno(error, 'EPERM')) {
      throw new PathAccessError(403, 'Permission denied')
    }
    if (!isErrno(error, 'ENOENT')) {
      throw new PathAccessError(500, 'Filesystem error')
    }
  }
  if (existing) {
    if (existing.isSymbolicLink()) {
      throw new PathAccessError(403, 'Symbolic links are not allowed')
    }
    if (existing.isDirectory()) {
      throw new PathAccessError(409, 'Path is a directory')
    }
    if (!existing.isFile()) {
      throw new PathAccessError(400, 'Path is not a regular file')
    }
    await assertRealInside(target, rootReal)
  }

  await assertRealInside(parentReal, rootReal)

  let handle
  try {
    handle = await open(
      target,
      constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | NOFOLLOW,
      0o666,
    )
  } catch (error) {
    if (isErrno(error, 'ELOOP')) {
      throw new PathAccessError(403, 'Symbolic links are not allowed')
    }
    if (isErrno(error, 'EISDIR')) {
      throw new PathAccessError(409, 'Path is a directory')
    }
    throw new PathAccessError(500, 'Unable to open file for writing')
  }

  try {
    const fdStat = await handle.stat()
    if (!fdStat.isFile()) {
      throw new PathAccessError(400, 'Path is not a regular file')
    }
    let written = 0
    while (written < bytes.byteLength) {
      const result = await handle.write(bytes, written, bytes.byteLength - written)
      if (result.bytesWritten === 0) {
        throw new PathAccessError(500, 'Short write')
      }
      written += result.bytesWritten
    }
  } finally {
    await handle.close()
  }
}

/**
 * Identity of the directory itself: device, file number and creation time.
 * A replacement folder at the same path gets a different value.
 */
export async function folderIdentity(path: string): Promise<string> {
  const info = await lstat(path, { bigint: true })
  if (!info.isDirectory()) throw new PathAccessError(409, 'The selected folder is unavailable')
  return createHash('sha256').update([info.dev, info.ino, info.birthtimeNs].join(':')).digest('hex')
}
