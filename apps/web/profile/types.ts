import { slugName } from '../../../packages/contracts/identity.ts'
import type { InstanceState, Mind, Slug } from '../../../packages/contracts/index.ts'

export type SlugSnapshot = {
  name: string
  group_description?: string
  mark: number
  model: string
  effort: string | null
  helper_model: string | null
  fallbacks: string[]
  auto_models?: string[]
  mind: Mind
}

export type ConfigHistoryEntry = {
  id: string
  slug: string
  revision: number
  actor: string
  data: SlugSnapshot
  created: string
}

export type RunDetail = {
  run: { kind: string; state: string; revision: number; error: string | null }
  context: {
    generation: number
    created: string
    system_prompt: string
    dynamic_context: Record<string, unknown>
    history: string[]
    tools: { name?: string; description?: string }[]
    pi: string
    model: string
    checkpoint: number | string | null
  }[]
  effects: { revision: number; call: string; tool: string; state: string; started: string }[]
}

export function slugToSnapshot(slug: Slug): SlugSnapshot {
  return {
    name: slug.name,
    group_description: slug.group_description,
    mark: slug.mark,
    model: slug.model,
    effort: slug.effort,
    helper_model: slug.helper_model,
    fallbacks: [...slug.fallbacks],
    auto_models: [...slug.auto_models],
    mind: { ...slug.mind },
  }
}

export { slugName }
export { markNames } from '../../../packages/contracts/identity.ts'

export function slugNameById(id: string | null | undefined, slugs: Slug[]) {
  const slug = slugs.find((item) => item.id === id)
  return slug && slugName(slug, slugs)
}

export function machineGrant(machine: InstanceState['machines'][number], slug: string) {
  const status = machine.folder?.active === false ? ', sharing stopped' : ''
  return `${machine.name} (${machine.grants[slug]}${status})`
}

/** Zones are checked when a routine is saved. */
export const formatStamp = (iso: string, timeZone?: string) =>
  new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(new Date(iso))

let zones: string[] | undefined
export function listTimeZones() {
  zones ??= Intl.supportedValuesOf('timeZone')
  if (!zones.includes('UTC')) zones.unshift('UTC')
  return zones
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
