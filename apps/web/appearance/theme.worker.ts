import { unzipSync } from 'fflate'
import { isRecord, mapTheme, parseVsCodeTheme, readJsonc } from './vscode.ts'
import type { VsCodeImportResult } from './vscode.ts'

export type ImportMessage = VsCodeImportResult | { labels: string[] }

class PackageError extends Error {}

function resolvePath(parent: string, path: unknown) {
  if (typeof path !== 'string' || /^\/|[:\\\x00]/.test(path) || !/\.jsonc?$/i.test(path)) {
    throw new PackageError(
      'Choose a theme with a relative JSON or JSONC path inside the extension.',
    )
  }
  const parts = parent.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (part === '.' || !part) continue
    if (part !== '..') parts.push(part)
    else if (parts.length > 1) parts.pop()
    else throw new PackageError('A theme path leads outside the extension.')
  }
  return parts.join('/')
}

// The archive stays in this disposable worker. Inflate only the exact member requested.
function readMember(bytes: Uint8Array, path: string) {
  let size: number | undefined
  const files = unzipSync(bytes, {
    filter(entry) {
      if (entry.name !== path) return false
      if (size !== undefined) throw new PackageError('Duplicate theme file in this extension.')
      size = entry.originalSize
      return true
    },
  })
  const data = files[path]
  if (!data) throw new PackageError('Missing extension manifest, theme or included file.')
  if (data.length !== size) throw new PackageError('Invalid theme file size in this extension.')
  return readJsonc(new TextDecoder('utf-8', { fatal: true }).decode(data))
}

function openExtension(bytes: Uint8Array) {
  const manifest = 'extension/package.json'
  const { contributes } = readMember(bytes, manifest)
  const themes = isRecord(contributes) && contributes.themes
  if (!Array.isArray(themes)) throw new PackageError('This extension contributes no color themes.')
  const variants = themes
    .filter(isRecord)
    .filter((t) => typeof t.path === 'string' && /\.jsonc?$/i.test(t.path))
  if (!variants.length) throw new PackageError('No contributed JSON color themes found.')
  const labels = variants.map(
    (t) => (typeof t.label === 'string' && t.label.trim()) || String(t.path),
  )

  function select(index: number) {
    const seen = new Set<string>()
    const colors = new Map<string, unknown>()
    let path = resolvePath(manifest, variants[index].path)
    while (true) {
      if (seen.has(path)) throw new PackageError('Circular theme include in this extension.')
      seen.add(path)
      const theme = readMember(bytes, path)
      if (isRecord(theme.colors)) {
        for (const [key, value] of Object.entries(theme.colors)) {
          if (!colors.has(key)) colors.set(key, value)
        }
      }
      if (theme.include === undefined) break
      path = resolvePath(path, theme.include)
    }
    return mapTheme({ name: labels[index], colors: Object.fromEntries(colors) })
  }
  return { labels, select }
}

let extension: ReturnType<typeof openExtension> | undefined

self.onmessage = async ({ data }: MessageEvent<File | number>) => {
  try {
    if (typeof data === 'number' && extension) {
      self.postMessage(extension.select(data))
    } else if (data instanceof File) {
      if (!/\.vsix$/i.test(data.name)) {
        self.postMessage(parseVsCodeTheme(await data.text(), data.name))
        return
      }
      extension = openExtension(new Uint8Array(await data.arrayBuffer()))
      self.postMessage(
        extension.labels.length === 1 ? extension.select(0) : { labels: extension.labels },
      )
    }
  } catch (error) {
    self.postMessage({
      ok: false,
      error:
        error instanceof PackageError
          ? error.message
          : 'Could not read this file. Check the archive and theme JSON.',
    })
  }
}
