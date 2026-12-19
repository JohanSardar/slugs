import aurora from './assets/aurora.webp'
import auroraLoop from './assets/aurora.webm'
import nova from './assets/nova.webp'
import novaLoop from './assets/nova.webm'
import dusk from './assets/dusk.webp'
import sunset from './assets/sunset.webp'
import confetti from './assets/confetti.webp'
import lake from './assets/lake.webp'
import night from './assets/night.webp'
import bloom from './assets/bloom.webp'
import city from './assets/city.webp'
import dunes from './assets/dunes.webp'
import mist from './assets/mist.webp'
import pine from './assets/pine.webp'
import space from './assets/space.webp'
import tide from './assets/tide.webp'

export const pictures = {
  aurora: { name: 'Northern lights', image: aurora, video: auroraLoop },
  nova: { name: 'Spectrum', image: nova, video: novaLoop },
  dusk: { name: 'After sunset', image: dusk },
  sunset: { name: 'Palm beach', image: sunset },
  confetti: { name: 'Night garden', image: confetti },
  lake: { name: 'Lake', image: lake },
  night: { name: 'Summit', image: night },
  bloom: { name: 'Poppies', image: bloom },
  city: { name: 'Neon street', image: city },
  dunes: { name: 'Canyon', image: dunes },
  mist: { name: 'Forest mist', image: mist },
  pine: { name: 'Sunlit woods', image: pine },
  space: { name: 'Nebula', image: space },
  tide: { name: 'Breakers', image: tide },
}
export const regions = {
  window: 'Backdrop',
  rail: 'Sidebar',
  chat: 'Conversation',
  detail: 'Side panel',
  draft: 'Composer',
  card: 'Cards',
}
export type Region = keyof typeof regions
export type Source = keyof typeof pictures | 'plain' | 'through' | 'upload' | 'local'
export type Layer = { source: Source; blur: number; opacity?: number }
export const defaultOpacity = (region: Region) =>
  region === 'window' ? 100 : region === 'draft' ? 42 : region === 'card' ? 15 : 22
export const treatments = ['Theme', 'Tint', 'Glass', 'Solid', 'Cut'] as const
export const roles = {
  text: 'Text',
  secondary: 'Secondary text',
  model: 'Model button',
  selection: 'Selected row',
} as const
export type Scene = {
  overrides?: Partial<Record<keyof typeof roles, string>>
  pill?: string
  joined: boolean
  treatment: (typeof treatments)[number]
  layers: Record<Region, Layer>
}
export const blankScene: Scene = {
  joined: false,
  treatment: 'Theme',
  layers: {
    window: { source: 'through', blur: 0 },
    rail: { source: 'through', blur: 0 },
    chat: { source: 'through', blur: 0 },
    detail: { source: 'through', blur: 0 },
    draft: { source: 'through', blur: 0 },
    card: { source: 'through', blur: 0 },
  },
}
export function readScene(value: unknown): Scene | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Scene
  if (!raw.layers) return null
  const base = blankScene
  const layers = { ...base.layers }
  for (const key of Object.keys(regions) as Region[]) {
    const item = raw.layers?.[key]
    if (
      !item ||
      typeof item.source !== 'string' ||
      !(
        Object.hasOwn(pictures, item.source) ||
        item.source === 'plain' ||
        item.source === 'upload' ||
        item.source === 'local' ||
        item.source === 'through'
      )
    )
      continue
    layers[key] = {
      source: item.source,
      blur: Number.isFinite(item.blur) ? Math.min(40, Math.max(0, item.blur)) : 0,
      opacity:
        typeof item.opacity === 'number' && Number.isFinite(item.opacity)
          ? Math.min(100, Math.max(0, item.opacity))
          : undefined,
    }
  }
  const overrides: Scene['overrides'] = {}
  for (const key of Object.keys(roles) as (keyof typeof roles)[]) {
    const hex = raw.overrides?.[key]
    if (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex)) overrides[key] = hex
  }
  return {
    overrides,
    layers,
    pill: typeof raw.pill === 'string' && /^#[0-9a-f]{6}$/i.test(raw.pill) ? raw.pill : undefined,
    joined: typeof raw.joined === 'boolean' ? raw.joined : base.joined,
    treatment: treatments.includes(raw.treatment) ? raw.treatment : base.treatment,
  }
}
