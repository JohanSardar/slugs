export type Kind =
  'image' | 'video' | 'audio' | 'pdf' | 'markdown' | 'table' | 'code' | 'text' | 'other'

const code = new Set(
  'js mjs cjs jsx ts tsx json jsonc yaml yml toml xml html htm css scss sql py rb go rs java kt swift c h cpp hpp cs php sh bash zsh ps1 lua r dart vue svelte ini env graphql proto dockerfile makefile'.split(
    ' ',
  ),
)
const plain = new Set('txt text log rtf srt vtt'.split(' '))
export const extension = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : name.toLowerCase()
}

export function kindOf(file: { name: string; mime: string }): Kind {
  const mime = file.mime.split(';')[0]
  const ext = extension(file.name)
  if (mime.startsWith('image/') || /^(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/.test(ext))
    return 'image'
  if (mime.startsWith('video/') || /^(mp4|webm|mov|m4v|ogv)$/.test(ext)) return 'video'
  if (mime.startsWith('audio/') || /^(mp3|wav|m4a|aac|ogg|oga|flac|opus)$/.test(ext)) return 'audio'
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf'
  if (mime === 'text/markdown' || ext === 'md' || ext === 'markdown') return 'markdown'
  if (mime === 'text/csv' || mime === 'text/tab-separated-values' || ext === 'csv' || ext === 'tsv')
    return 'table'
  // Office MIME types mention XML, but the files are zip archives.
  if (/^(docx|xlsx|pptx)$/.test(ext) || mime.includes('officedocument')) return 'other'
  if (code.has(ext) || /json|xml|javascript|typescript|yaml|toml|x-sh|sql/.test(mime)) return 'code'
  if (mime.startsWith('text/') || plain.has(ext)) return 'text'
  return 'other'
}

export const isText = (kind: Kind) =>
  kind === 'markdown' || kind === 'table' || kind === 'code' || kind === 'text'
