import type { Mind, Slug } from '../../../packages/contracts/index.ts'

export type Settings = Partial<Pick<Slug, 'mark' | 'model'>> & { mind: Mind }
export const marks = [0, 1, 2, 3, 4]
const format = 'slugs-template-v1'
// Templates saved under the former name still open.
const formerFormat = 'rinkie-template-v1'

function portable(name: string) {
  return name === 'SOUL.md' || name === 'AGENTS.md' || name.startsWith('skills/')
}

// Project both a live profile and an imported file onto the same small set of fields.
// Never spread a Slug or untrusted JSON into a draft, request or download.
export function select({ mark, model, mind }: Settings, keys?: Set<string>): Settings {
  const wants = (key: string) => !keys || keys.has(key)
  return {
    mark: wants('mark') ? mark : undefined,
    model: wants('model') ? model : undefined,
    mind: Object.fromEntries(Object.entries(mind).filter(([key]) => portable(key) && wants(key))),
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// JSON can encode NUL and lone surrogates. PostgreSQL text and jsonb cannot.
function text(value: unknown): value is string {
  return typeof value === 'string' && value.isWellFormed() && !value.includes('\0')
}

export async function readTemplate(file: File): Promise<Settings> {
  const bytes = await file.arrayBuffer()
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (!record(value) || (value.format !== format && value.format !== formerFormat))
    throw Error('Invalid template')
  const { mark, model, mind = {} } = value
  // Slugs store a nonnegative PostgreSQL integer. Several IDs can share a glyph.
  if (
    mark !== undefined &&
    (typeof mark !== 'number' || !Number.isInteger(mark) || mark < 0 || mark > 2_147_483_647)
  )
    throw Error('Invalid mark')
  if (model !== undefined && (!text(model) || !model.trim())) throw Error('Invalid model')
  if (!record(mind)) throw Error('Invalid instructions')
  const files: Mind = {}
  // Match the profile contract's trimming of identifiers only.
  for (const [name, body] of Object.entries(mind)) {
    const key = name.trim()
    if (!portable(key)) continue
    if (!text(body) || !text(key)) throw Error('Invalid instructions')
    files[key] = body
  }
  if (mark === undefined && !model && !Object.keys(files).length) throw Error('Empty template')
  return { mark, model: model?.trim(), mind: files }
}

export function download(settings: Settings) {
  const file = new Blob([JSON.stringify({ format, ...select(settings) }, null, 2)], {
    type: 'application/json',
  })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = 'Slug template.json'
  link.click()
  URL.revokeObjectURL(link.href)
}
