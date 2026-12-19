// Public wire types. Provider keys, raw tool transcripts and lease tokens stay on the Instance.
export type Mode = 'auto' | 'ask' | 'full'
export const mindFiles = [
  'SOUL.md',
  'AGENTS.md',
  'USER.md',
  'MEMORY.md',
  'TOOLS.md',
  'HEARTBEAT.md',
] as const
export type Mind = Record<string, string>
export type Rink = {
  id: string
  name: string
  group_description: string
  mark: number
  model: string
  effort: string | null
  mode: Mode
  helper_model: string | null
  check_model: string | null
  fallbacks: string[]
  auto_models: string[]
  mind: Mind
  shares: string[]
  contacts: string[]
  revision: number
}
export type Chat = {
  automatic_title?: boolean
  id: string
  title: string
  members: string[]
  kind: 'main' | 'chat' | 'group' | 'isolated' | 'temporary' | 'thread'
  origin: string | null
  branch: boolean
  temporary: boolean
  created: string
}
export type Ref = { file: string; version: number }
export type LibraryFile = Ref & {
  name: string
  hash: string
  mime: string
  bytes: number
  created: string
  chat: string
  rink: string
  run: string | null
  revision: number | null
  pinned: boolean
  folder: string
}
import type { Card } from './cards.ts'
export type { Card, Line, Place, Stop, Trip } from './cards.ts'
export type Citation = (
  ({ type: 'file' } & Ref) | { type: 'quote'; message: string; text: string }
) & {
  at?: number
  label?: string
  icon?: 'file' | 'quote' | 'link' | 'place' | 'image' | 'code' | 'calendar'
  note?: string
}
export type Mention = { type: 'mention'; rink: string; at: number; label: string }
export type Part = Citation | Card | Mention
export type Choice = { part: number; option: number }
export type Message = {
  id: string
  chat: string
  rink: string | null
  role: 'user' | 'assistant' | 'event'
  body: string
  parts: Part[]
  correction?: number | null
  choice: Choice | null
  reply: string | null
  run: string | null
  created: string
  seq: string
  pinned: boolean
  bookmarked: boolean
}
export type RunState =
  'queued' | 'running' | 'waiting' | 'checking' | 'done' | 'failed' | 'stopped' | 'paused'
export type Lookup = {
  tool: 'find' | 'read_file' | 'use' | 'computer' | 'harness'
  where?: string
  file?: string
  op?: string
  account?: string
  state: string
}
export type Run = {
  id: string
  chat: string
  rink: string
  parent: string | null
  root: string
  origin: string | null
  kind: 'chat' | 'helper' | 'check' | 'routine' | 'peer'
  routine?: string | null
  occurrence?: string | null
  quiet?: boolean
  routing?: boolean
  computer?: string | null
  title: string
  state: RunState
  revision: number
  consumed?: number
  correction?: string | null
  progress: string | null
  partial: string
  firstOutput?: string | null
  streamStart?: string | null
  pendingParts?: Part[]
  lookups?: Lookup[] | null
  operations?: { tool: string; op?: string; account?: string }[]
  verdict?: string
  error: string | null
  result: string | null
  created: string
  updated: string
  model: string | null
  effort: string | null
}
export type Rule = {
  id: string
  rink: string
  chat: string
  title: string
  instruction: string
  trigger: string
  zone: string
  enabled: boolean
  version?: number
  starts_at?: string | null
  ends_at?: string | null
  computer?: string | null
  model?: string | null
  effort?: string | null
  next_at: string | null
  last_at: string | null
}
export type ChatSetup = {
  target: 'setup'
  kind: 'app' | 'account' | 'computer' | 'machine' | 'custom'
  id: string
  label: string
  write?: boolean
}
export type Decision = {
  id: string
  run: string
  revision: number
  kind: 'answer' | 'approval'
  question: string
  action: Record<string, unknown> | null
  outcome?: string | null
  outcomeError?: string | null
  answerSource?: 'control' | 'chat' | 'setup' | null
  answer: string | null
  created: string
  resolved: string | null
}
export type Memory = {
  id: string
  rink: string
  readers: string[]
  reader_revisions: Record<string, string>
  body: string
  source: string | null
  created: string
}
export type Notice = {
  id: string
  chat: string
  run: string | null
  title: string
  body: string
  seen: boolean
  created: string
}
// User-configured local model IDs include the serving address fingerprint.
export function modelProvider(id: string) {
  return id.startsWith('local@') ? 'local' : id.split('/')[0]
}
export type ModelOption = {
  id: string
  name: string
  provider: string
  contextWindow: number
  efforts: string[]
}
export type LocalModel = {
  revision: string
  address?: string
  model?: string
  managed: boolean
  loopback: boolean
  override: boolean
  restricted: boolean
  hasKey: boolean
}
export type Provider = {
  id: string
  name: string
  connected: boolean
  oauth: boolean
  local?: LocalModel
}
export type Computer = {
  idleSeconds: number | null
  settingsVersion: number
  harnesses: import('./harnesses.ts').HarnessGrant[]
  id: string
  name: string
  location: 'e2b' | 'daytona' | 'docker' | 'unconfigured'
  owner: string
  members: string[]
  mode: 'auto' | 'always' | 'manual'
  state: string
  control: string | null
  controlRevision: string
  updated: string
}
export type Connection = {
  providerLabel?: string | null
  id: string
  kind: 'mcp' | 'google' | 'github' | 'slack' | 'webdav' | 'microsoft'
  name: string
  url: string | null
  grants: Record<string, 'read' | 'write'>
  personalAccess?: 'read' | 'write' | null
  services?: string[] | null
  askFirst: boolean
  approvalRevision: number
  capabilities: { name: string; description: string; readOnly: boolean; services?: string[] }[]
  error: string | null
  version: number
}
export type Device = { id: string; name: string; created: string; account: boolean }
export type InstanceState = {
  cursor: string
  device: string
  rinks: Rink[]
  chats: Chat[]
  messages: Message[]
  runs: Run[]
  decisions: Decision[]
  files: LibraryFile[]
  memories: Memory[]
  routines: Rule[]
  notices: Notice[]
  connections: Connection[]
  computers: Computer[]
  machines: {
    id: string
    name: string
    url: string
    /** online and mine are set only for a folder shared from a remote Mac. */
    folder?: { active: boolean; path?: string; online?: boolean; mine?: boolean }
    grants: Record<string, 'read' | 'write'>
    version: number
  }[]
  devices: Device[]
}
export type EventRecord = {
  seq: string
  v: number
  chat: string | null
  run: string | null
  kind: string
  data: Record<string, unknown>
  created: string
}
export type Submission = {
  zone?: string
  id: string
  chat: string
  body: string
  parts?: Part[]
  choice?: Choice
  reply?: string
  targets?: string[]
  computer?: string
  model?: string
  effort?: string
}
export type RunAction = 'stop' | 'pause' | 'resume' | 'steer' | 'retry'
