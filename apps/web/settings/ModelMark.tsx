import { KeyRound, Server } from 'lucide-react'
import { modelProvider, type ModelOption } from '../../../packages/contracts/index.ts'
import './settings.css'

// Marks from LobeHub Icons 1.107.0 (MIT), bundled so nothing loads from another site.
const files = import.meta.glob<string>('./marks/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
})
const url = (mark: string) => files['./marks/' + mark + '.svg']
// One-color marks take the text color, so they stay legible in every theme.
const mono = new Set([
  'openai',
  'groq',
  'xai',
  'openrouter',
  'opencode',
  'moonshot',
  'vercel',
  'copilot',
  'zai',
  'baseten',
  'xiaomi',
])
// Pi provider IDs start with their company's mark name, apart from these.
const aliases: [string, string][] = [
  ['moonshotai', 'moonshot'],
  ['kimi', 'moonshot'],
  ['amazon-bedrock', 'bedrock'],
  ['github-copilot', 'copilot'],
  ['ant-ling', 'ant'],
]
const direct = Object.keys(files)
  .map((file) => file.slice('./marks/'.length, -'.svg'.length))
  .filter((mark) => !aliases.some(([, alias]) => alias === mark))
const providerMark = (id: string) =>
  aliases.find(([prefix]) => id.startsWith(prefix))?.[1] ?? direct.find((m) => id.startsWith(m))
// A gateway serves other companies' models. Show the maker that its model ID names.
const makers: [RegExp, string][] = [
  [/(^|[/.])claude/, 'anthropic'],
  [/(^|[/.])(gpt|o\d|codex|chatgpt)/, 'openai'],
  [/(^|[/.])(gemini|gemma)/, 'google'],
  [/(^|[/.])grok/, 'xai'],
  [/(^|[/.])deepseek/, 'deepseek'],
  [/(^|[/.])(mistral|codestral|devstral|magistral)/, 'mistral'],
  [/(^|[/.])kimi/, 'moonshot'],
  [/(^|[/.])minimax/, 'minimax'],
  [/(^|[/.])(llama|muse)/, 'meta'],
  [/(^|[/.])glm/, 'zai'],
  [/(^|[/.])qwen/, 'qwen'],
  [/(^|[/.])(nemotron|nvidia)/, 'nvidia'],
  [/(^|[/.])mimo/, 'xiaomi'],
]

function Glyph({ mark, size }: { mark: string; size: number }) {
  if (mono.has(mark))
    return (
      <span
        aria-hidden
        className="rk-brandmark"
        style={{ width: size, height: size, maskImage: 'url("' + url(mark) + '")' }}
      />
    )
  return <img className="rk-brandmark-image" src={url(mark)} alt="" width={size} height={size} />
}

/** A provider's own mark. Providers without a bundled mark get a plain key. */
export function ProviderMark({ id, size = 18 }: { id: string; size?: number }) {
  const mark = providerMark(id)
  if (mark) return <Glyph mark={mark} size={size} />
  const Icon = id.startsWith('local') ? Server : KeyRound
  return <Icon size={size} aria-hidden className="rk-setting-icon" />
}

/** The mark of the company that makes a model, or of the provider serving it. */
export function ModelMark({ id, size = 16 }: { id: string; size?: number }) {
  const provider = modelProvider(id)
  const model = id.slice(id.indexOf('/') + 1).toLowerCase()
  const maker = makers.find(([pattern]) => pattern.test(model))?.[1]
  return maker ? <Glyph mark={maker} size={size} /> : <ProviderMark id={provider} size={size} />
}

export const modelName = (id: string, models: ModelOption[]) =>
  models.find((m) => m.id === id)?.name ?? id.slice(id.indexOf('/') + 1)
