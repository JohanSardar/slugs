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

const PRESETS = new Set<PresetId>(['apricot', 'graphite', 'alpine'])
const MODES = new Set<ColorMode>(['auto', 'light', 'dark', 'system'])
const DENSITIES = new Set<Density>(['tight', 'compact', 'relaxed'])
const FONTS = new Set<FontChoice>(['system', 'sans', 'serif', 'mono'])
const MOTIONS = new Set<MotionMode>(['system', 'reduce', 'full'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

function sanitizeImported(raw: unknown): ImportedTheme | null {
  if (!isRecord(raw)) return null
  if (typeof raw.name !== 'string' || !raw.name.trim()) return null
  if (!isHexColor(raw.bg)) return null
  const result: ImportedTheme = {
    name: raw.name.trim(),
    bg: raw.bg,
  }
  for (const key of [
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
  ] as const) {
    const color = raw[key]
    if (isHexColor(color)) result[key] = color
  }
  if (isHexColor(raw.rail)) result.rail = raw.rail
  if (isHexColor(raw.ink)) result.ink = raw.ink
  if (isHexColor(raw.accent)) result.accent = raw.accent
  if (isHexColor(raw.link)) result.link = raw.link
  if (isHexColor(raw.danger)) result.danger = raw.danger
  return result
}

function sanitizeWallpaper(raw: unknown): WallpaperRef {
  if (!isRecord(raw)) return DEFAULT_THEME.wallpaper
  if (raw.kind === 'preset') return { kind: 'preset' }
  if (raw.kind === 'none') return { kind: 'none' }
  if (
    raw.kind === 'media' &&
    typeof raw.id === 'string' &&
    raw.id.length > 0 &&
    (raw.mediaKind === 'image' || raw.mediaKind === 'video') &&
    typeof raw.name === 'string' &&
    typeof raw.mime === 'string'
  ) {
    return {
      kind: 'media',
      id: raw.id,
      mediaKind: raw.mediaKind,
      name: raw.name,
      mime: raw.mime,
    }
  }
  return DEFAULT_THEME.wallpaper
}

export function sanitizeTheme(raw: unknown): Theme {
  if (!isRecord(raw)) return DEFAULT_THEME

  const preset =
    typeof raw.preset === 'string' && PRESETS.has(raw.preset as PresetId)
      ? (raw.preset as PresetId)
      : DEFAULT_THEME.preset

  const mode =
    typeof raw.mode === 'string' && MODES.has(raw.mode as ColorMode)
      ? (raw.mode as ColorMode)
      : DEFAULT_THEME.mode

  const accent = isHexColor(raw.accent) ? raw.accent : null

  const density =
    typeof raw.density === 'string' && DENSITIES.has(raw.density as Density)
      ? (raw.density as Density)
      : DEFAULT_THEME.density

  const font =
    typeof raw.font === 'string' && FONTS.has(raw.font as FontChoice)
      ? (raw.font as FontChoice)
      : DEFAULT_THEME.font

  const rawScale =
    typeof raw.scale === 'number' && Number.isFinite(raw.scale) ? raw.scale : DEFAULT_THEME.scale
  const scale = Math.min(18, Math.max(12, Math.round(rawScale)))

  const motion =
    typeof raw.motion === 'string' && MOTIONS.has(raw.motion as MotionMode)
      ? (raw.motion as MotionMode)
      : DEFAULT_THEME.motion

  const wallpaper = sanitizeWallpaper(raw.wallpaper)
  const wallpaperMotion = typeof raw.wallpaperMotion === 'boolean' ? raw.wallpaperMotion : true
  const imported = sanitizeImported(raw.imported)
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
    preset,
    scene,
    artwork,
    trip: raw.trip === 'story' ? 'story' : DEFAULT_THEME.trip,
    mode,
    accent,
    density,
    font,
    scale,
    motion,
    wallpaper,
    wallpaperMotion,
    imported,
  }
}

export function loadStoredTheme(): Theme {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return DEFAULT_THEME
  }
  try {
    const text = window.localStorage.getItem(STORAGE_KEY)
    if (!text) return DEFAULT_THEME
    return sanitizeTheme(JSON.parse(text))
  } catch {
    return DEFAULT_THEME
  }
}

export function saveStoredTheme(theme: Theme): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(theme))
  } catch {
    // Ignore quota or restricted storage errors.
  }
}
