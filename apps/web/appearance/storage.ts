import { readScene, regions, type Region } from './scenes.ts'
import { DEFAULT_THEME } from './types.ts'
import type {
  ColorMode,
  Density,
  FontChoice,
  ImportedTheme,
  MotionMode,
  PresetId,
  Theme,
  WallpaperRef,
} from './types.ts'

export const STORAGE_KEY = 'slugs.appearance.v1'

// Rinkie is the former name. Move this browser's saved settings to the new key prefix once.
const formerPrefix = 'rinkie.'
try {
  for (const key of Object.keys(localStorage))
    if (key.startsWith(formerPrefix)) {
      localStorage.setItem('slugs.' + key.slice(formerPrefix.length), localStorage.getItem(key)!)
      localStorage.removeItem(key)
    }
} catch {
  // Storage is unavailable in this window.
}

const presets: PresetId[] = ['apricot', 'graphite', 'alpine']
const modes: ColorMode[] = ['light', 'dark', 'system']
const densities: Density[] = ['tight', 'compact', 'relaxed']
const fonts: FontChoice[] = ['system', 'sans', 'serif', 'mono']
const motions: MotionMode[] = ['system', 'reduce', 'full']
const colors = [
  'rail',
  'ink',
  'accent',
  'link',
  'danger',
  'railInk',
  'input',
  'inputInk',
  'placeholder',
  'inputBorder',
  'selection',
  'selectionInk',
  'hover',
  'button',
  'buttonInk',
  'focus',
  'raised',
  'muted',
  'border',
  'quote',
] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const oneOf = <T extends string>(choices: T[], value: unknown, fallback: T) =>
  choices.includes(value as T) ? (value as T) : fallback

function sanitizeImported(raw: unknown): ImportedTheme | null {
  if (!isRecord(raw) || typeof raw.name !== 'string' || !raw.name.trim() || !isHexColor(raw.bg))
    return null
  const result: ImportedTheme = { name: raw.name.trim(), bg: raw.bg }
  for (const key of colors) if (isHexColor(raw[key])) result[key] = raw[key]
  return result
}

function sanitizeWallpaper(raw: unknown): WallpaperRef {
  if (!isRecord(raw)) return DEFAULT_THEME.wallpaper
  if (raw.kind === 'preset' || raw.kind === 'none') return { kind: raw.kind }
  if (
    raw.kind === 'media' &&
    typeof raw.id === 'string' &&
    raw.id.length > 0 &&
    (raw.mediaKind === 'image' || raw.mediaKind === 'video') &&
    typeof raw.name === 'string' &&
    typeof raw.mime === 'string'
  )
    return { kind: 'media', id: raw.id, mediaKind: raw.mediaKind, name: raw.name, mime: raw.mime }
  return DEFAULT_THEME.wallpaper
}

export function sanitizeTheme(raw: unknown): Theme {
  if (!isRecord(raw)) return DEFAULT_THEME
  const scale = typeof raw.scale === 'number' && Number.isFinite(raw.scale) ? raw.scale : 14
  const wallpaper = sanitizeWallpaper(raw.wallpaper)
  const artwork: Theme['artwork'] = {}
  const scene = readScene(raw.scene)
  for (const key of Object.keys(regions) as Region[]) {
    const ref = sanitizeWallpaper(isRecord(raw.artwork) ? raw.artwork[key] : undefined)
    if (ref.kind === 'media') artwork[key] = ref
    const layer = scene?.layers[key]
    if (
      layer &&
      ((layer.source === 'local' && !artwork[key]) ||
        (layer.source === 'upload' && wallpaper.kind !== 'media'))
    )
      layer.source = 'plain'
  }
  return {
    preset: oneOf(presets, raw.preset, DEFAULT_THEME.preset),
    scene,
    artwork,
    trip: raw.trip === 'story' ? 'story' : 'original',
    // Auto was the same as Light.
    mode: raw.mode === 'auto' ? 'light' : oneOf(modes, raw.mode, DEFAULT_THEME.mode),
    accent: isHexColor(raw.accent) ? raw.accent : null,
    density: oneOf(densities, raw.density, DEFAULT_THEME.density),
    font: oneOf(fonts, raw.font, DEFAULT_THEME.font),
    scale: Math.min(18, Math.max(12, Math.round(scale))),
    motion: oneOf(motions, raw.motion, DEFAULT_THEME.motion),
    wallpaper,
    wallpaperMotion: typeof raw.wallpaperMotion === 'boolean' ? raw.wallpaperMotion : true,
    imported: sanitizeImported(raw.imported),
  }
}

export function loadStoredTheme(): Theme {
  try {
    return sanitizeTheme(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'))
  } catch {
    return DEFAULT_THEME
  }
}

export function saveStoredTheme(theme: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(theme))
  } catch {
    // Ignore quota or restricted storage errors.
  }
}
