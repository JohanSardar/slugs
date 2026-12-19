import { rinkName } from '../../../packages/contracts/identity.ts'
import type { InstanceState, Mind, Mode, Rink } from '../../../packages/contracts/index.ts'

export type RinkSnapshot = {
  name: string
  group_description?: string
  mark: number
  model: string
  effort: string | null
  helper_model: string | null
  check_model: string | null
  fallbacks: string[]
  auto_models?: string[]
  mode: Mode
  mind: Mind
  shares: string[]
  contacts?: string[]
}

export type ConfigHistoryEntry = {
  id: string
  rink: string
  revision: number
  actor: string
  data: RinkSnapshot
  created: string
}

export type ContextRecord = {
  run: string
  generation: number
  revision: number
  created: string
  system_prompt: string
  dynamic_context: Record<string, unknown>
  history: string[]
  tools: Array<{ name?: string; description?: string; [key: string]: unknown }>
  pi: string
  model: string
  checkpoint: number | string | null
}

export type RunEffect = {
  run: string
  revision: number
  call: string
  tool: string
  args: Record<string, unknown>
  state: string
  started: string
  finished: string | null
}

export type RunDetail = {
  run: {
    id: string
    kind: string
    chat: string
    rink: string
    state: string
    revision: number
    progress: string | null
    created: string
    updated: string
    error: string | null
    result: string | null
  }
  events: Array<{ seq: string; kind: string; created: string; data: Record<string, unknown> }>
  context: ContextRecord[]
  transcript: Array<{ seq: string; revision: number; message: unknown; created: string }>
  changes: Array<{ revision: number; instruction: string }>
  effects: RunEffect[]
}

export function rinkToSnapshot(rink: Rink): RinkSnapshot {
  return {
    name: rink.name,
    group_description: rink.group_description,
    mark: rink.mark,
    model: rink.model,
    effort: rink.effort,
    helper_model: rink.helper_model,
    check_model: rink.check_model,
    fallbacks: [...rink.fallbacks],
    auto_models: [...rink.auto_models],
    mode: rink.mode,
    mind: { ...rink.mind },
    shares: [...rink.shares],
    contacts: [...rink.contacts],
  }
}

export { rinkName }
export { markNames } from '../../../packages/contracts/identity.ts'

export function rinkNameById(id: string | null | undefined, rinks: Rink[]) {
  const rink = rinks.find((item) => item.id === id)
  return rink && rinkName(rink, rinks)
}

export function machineGrant(machine: InstanceState['machines'][number], rink: string) {
  const status = machine.folder?.active === false ? ', sharing stopped' : ''
  return `${machine.name} (${machine.grants[rink]}${status})`
}

export function formatStamp(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      ...(timeZone ? { timeZone } : {}),
    }).format(date)
  } catch {
    return date.toLocaleString()
  }
}

export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

const FALLBACK_ZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Sao_Paulo',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Stockholm',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Pacific/Auckland',
]

let cachedZones: string[] | null = null

export function listTimeZones(): string[] {
  if (cachedZones) return cachedZones
  try {
    const supported = (
      Intl as { supportedValuesOf?: (key: string) => string[] }
    ).supportedValuesOf?.('timeZone')
    if (supported && supported.length > 0) {
      cachedZones = supported.includes('UTC') ? supported : ['UTC', ...supported]
      return cachedZones
    }
  } catch {
    // Fallback below.
  }
  const local = localTimeZone()
  cachedZones = FALLBACK_ZONES.includes(local) ? FALLBACK_ZONES : [local, ...FALLBACK_ZONES]
  return cachedZones
}

const zoneLabels = new Map<string, string>()

/** A time zone as people say it: `Central Time — Chicago`. */
export function timeZoneLabel(zone: string): string {
  let label = zoneLabels.get(zone)
  if (label) return label
  const [region, ...path] = zone.replaceAll('_', ' ').split('/')
  // America/Indiana/Knox reads as Knox, Indiana.
  const city = path.reverse().join(', ')
  let name = ''
  try {
    name =
      new Intl.DateTimeFormat(undefined, { timeZone: zone, timeZoneName: 'longGeneric' })
        .formatToParts()
        .find((part) => part.type === 'timeZoneName')?.value ?? ''
  } catch {
    // An unknown zone keeps its city.
  }
  label = city ? [name, city].filter(Boolean).join(' — ') : region
  zoneLabels.set(zone, label)
  return label
}

export function makeRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}
