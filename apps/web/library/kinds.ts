import type { LibraryFile } from '../../../packages/contracts/index.ts'

import { extension, kindOf } from '../../../packages/library/kinds.ts'
export { extension, isText, kindOf, type Kind } from '../../../packages/library/kinds.ts'

const labels: Record<string, string> = {
  md: 'Markdown',
  markdown: 'Markdown',
  txt: 'Text',
  csv: 'CSV',
  tsv: 'TSV',
  pdf: 'PDF',
  jpg: 'JPEG',
  jpeg: 'JPEG',
  htm: 'HTML',
}

export function typeLabel(file: Pick<LibraryFile, 'name' | 'mime'>) {
  const ext = extension(file.name)
  if (labels[ext]) return labels[ext]
  if (file.name.includes('.') && ext.length <= 5) return ext.toUpperCase()
  const sub = file.mime.split(';')[0].split('/')[1]
  return sub && sub !== 'octet-stream' ? sub.toUpperCase() : 'File'
}

/** Word, Excel and PowerPoint files that the Library can read as text and tables. */
export const officeKinds = { docx: 'document', xlsx: 'sheet', pptx: 'slides' } as const
export const isOffice = (name: string) => Object.hasOwn(officeKinds, extension(name))

export const isHtml = (file: Pick<LibraryFile, 'name' | 'mime'>) =>
  ['html', 'htm'].includes(extension(file.name)) || file.mime.split(';')[0] === 'text/html'

/**
 * A file's name as a title: no extension, and words instead of separators. Source code
 * keeps its exact name. Downloads, renaming and deletion always use the real name.
 */
export function displayName(file: Pick<LibraryFile, 'name' | 'mime'>) {
  const kind = kindOf(file)
  if ((kind === 'code' && !isHtml(file)) || (kind === 'other' && !isOffice(file.name)))
    return file.name
  const base = file.name.replace(/\.(?=\w*[a-z])\w{1,8}$/i, '')
  // A name that already has spaces was written to be read. Cameras and recorders name media.
  if (/\s/.test(base) || kind === 'image' || kind === 'video' || kind === 'audio') return base
  // Hyphens inside dates and ranges stay: 2026-12-14.
  const words = base.replace(/(?<!\d)[-_]+|[-_]+(?!\d)/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : file.name
}

/** A document that opens as a page: HTML or Markdown. */
export const isDocument = (file: Pick<LibraryFile, 'name' | 'mime'>) =>
  kindOf(file) === 'markdown' || isHtml(file)

export function size(bytes: number) {
  if (bytes < 1000) return bytes + ' B'
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return (value < 10 ? value.toFixed(1) : Math.round(value)) + ' ' + units[unit]
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' })
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const year = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const exact = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function when(iso: string, now = Date.now()) {
  const date = new Date(iso)
  const seconds = (date.getTime() - now) / 1000
  const abs = Math.abs(seconds)
  if (abs < 60) return 'just now'
  if (abs < 3600) return relative.format(Math.round(seconds / 60), 'minute')
  if (abs < 86400) return relative.format(Math.round(seconds / 3600), 'hour')
  if (abs < 7 * 86400) return relative.format(Math.round(seconds / 86400), 'day')
  return (date.getFullYear() === new Date(now).getFullYear() ? day : year).format(date)
}
export const exactTime = (iso: string) => exact.format(new Date(iso))

export type Entry = {
  file: string
  name: string
  folder: string
  pinned: boolean
  chat: string
  slug: string
  /** Oldest first. */
  versions: LibraryFile[]
  latest: LibraryFile
}

export function entries(files: LibraryFile[]) {
  const byFile = new Map<string, LibraryFile[]>()
  for (const row of files) {
    const list = byFile.get(row.file)
    if (list) list.push(row)
    else byFile.set(row.file, [row])
  }
  const result = new Map<string, Entry>()
  for (const [file, versions] of byFile) {
    versions.sort((a, b) => a.version - b.version)
    const latest = versions[versions.length - 1]
    result.set(file, {
      file,
      name: latest.name,
      folder: latest.folder,
      pinned: latest.pinned,
      chat: latest.chat,
      slug: latest.slug,
      versions,
      latest,
    })
  }
  return result
}

export const newestFirst = (a: Entry, b: Entry) =>
  b.latest.created.localeCompare(a.latest.created) || a.name.localeCompare(b.name)

export function libraryType(file: LibraryFile) {
  const kind = kindOf(file)
  if (kind === 'image' || kind === 'video' || kind === 'audio') return 'Media'
  return isDocument(file) ? 'Pages' : 'Files'
}
