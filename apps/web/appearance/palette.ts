import type { CSSProperties } from 'react'
import { clampChroma, formatHex, oklch, parse as parseColor, rgb, wcagContrast } from 'culori'
import alpineLakeUrl from './assets/lake.webp'
import alpineNightUrl from './assets/night.webp'
import type {
  Density,
  FontChoice,
  PresetId,
  ResolvedAppearance,
  ResolvedTokens,
  Theme,
} from './types.ts'

// Provenance for bundled Alpine study images (copied from docs/design/shell/images/):
// - lake.webp: Unsplash photo-1470770841072-f978cf4d019e (see docs/design/shell/README.md)
// - night.webp: Unsplash photo-1519681393784-d120267933ba (see docs/design/shell/README.md)

export type PresetVariant = {
  surface: string
  rail: string
  raised: string
  ink: string
  muted: string
  accent: string
  action: string
  onAction: string
  selected: string
  lineAlpha: number
  edgeAlpha: number
  hoverAlpha: number
  backdrop: string
  backdropImageUrl?: string
  backdropExtremes: readonly string[]
  railAlpha: number
  panelAlpha: number
}

export type PresetDefinition = {
  id: PresetId
  name: string
  description: string
  light: PresetVariant
  dark: PresetVariant
}

// Approved preset tokens derived from final computed values in docs/design/shell/scenes.css
// and docs/design/shell/style.css.
export const PRESETS: Record<PresetId, PresetDefinition> = {
  apricot: {
    id: 'apricot',
    name: 'Apricot',
    description: 'Warm soft sunset',
    light: {
      surface: '#fffaf7',
      rail: '#fff8f3',
      raised: '#fffaf7',
      ink: '#302830',
      muted: '#6f5860',
      accent: '#a13d21',
      action: '#a43e22',
      onAction: '#ffffff',
      selected: 'rgba(255, 250, 247, 0.73)',
      lineAlpha: 0.1,
      edgeAlpha: 0.18,
      hoverAlpha: 0.06,
      backdrop:
        'radial-gradient(ellipse 58% 82% at 86% 92%, #ff9c74, transparent), radial-gradient(ellipse 67% 80% at 14% 108%, #ffc598, transparent), radial-gradient(ellipse 66% 74% at 65% 10%, #fff0de, transparent), linear-gradient(125deg, #b0b4ec, #f7caca)',
      backdropExtremes: ['#ff9c74', '#ffc598', '#fff0de', '#b0b4ec', '#f7caca'],
      railAlpha: 0.68,
      panelAlpha: 0.624,
    },
    dark: {
      surface: '#292331',
      rail: '#27232e',
      raised: '#393242',
      ink: '#f8f1ef',
      muted: '#d2bfca',
      accent: '#ffb88c',
      action: '#ffb492',
      onAction: '#2b1720',
      selected: 'rgba(248, 241, 239, 0.12)',
      lineAlpha: 0.12,
      edgeAlpha: 0.2,
      hoverAlpha: 0.07,
      backdrop:
        'radial-gradient(ellipse 58% 82% at 86% 92%, #a2493b, transparent), radial-gradient(ellipse 67% 80% at 14% 108%, #774a57, transparent), radial-gradient(ellipse 66% 74% at 65% 10%, #594352, transparent), linear-gradient(125deg, #494577, #612c57)',
      backdropExtremes: ['#494577', '#612c57', '#a2493b', '#774a57', '#594352'],
      railAlpha: 0.68,
      panelAlpha: 0.624,
    },
  },
  // White page, quiet warm-grey sidebar and charcoal ink. Depth comes from a hairline and
  // a small step in fill, never from a shadow.
  graphite: {
    id: 'graphite',
    name: 'Graphite',
    description: 'Crisp studio neutral',
    light: {
      surface: '#ffffff',
      rail: '#f7f7f5',
      raised: '#ffffff',
      ink: '#37352f',
      muted: '#6b6963',
      accent: '#246755',
      action: '#37352f',
      onAction: '#ffffff',
      selected: 'rgba(55, 53, 47, 0.08)',
      lineAlpha: 0.1,
      edgeAlpha: 0.18,
      hoverAlpha: 0.05,
      backdrop: '#f7f7f5',
      backdropExtremes: ['#f7f7f5'],
      railAlpha: 1,
      panelAlpha: 1,
    },
    dark: {
      surface: '#191919',
      rail: '#202020',
      raised: '#262626',
      ink: '#f1f0ed',
      muted: '#b1b0ac',
      accent: '#92cfb9',
      action: '#f1f0ed',
      onAction: '#191919',
      selected: 'rgba(241, 240, 237, 0.1)',
      lineAlpha: 0.1,
      edgeAlpha: 0.18,
      hoverAlpha: 0.06,
      backdrop: '#202020',
      backdropExtremes: ['#202020'],
      railAlpha: 1,
      panelAlpha: 1,
    },
  },
  alpine: {
    id: 'alpine',
    name: 'Alpine',
    description: 'Cool misty ridge',
    light: {
      surface: '#fbfcf6',
      rail: '#e5f1ed',
      raised: '#fbfcf6',
      ink: '#142e2b',
      muted: '#445e59',
      accent: '#006554',
      action: '#116857',
      onAction: '#ffffff',
      selected: 'rgba(251, 252, 246, 0.73)',
      lineAlpha: 0.1,
      edgeAlpha: 0.18,
      hoverAlpha: 0.06,
      backdrop: 'linear-gradient(135deg, #b5d6dc, #dbeae5 52%, #9abcc7)',
      backdropImageUrl: alpineLakeUrl,
      backdropExtremes: ['#162624', '#8bbbc4', '#f2f5f2'],
      railAlpha: 0.85,
      panelAlpha: 0.91,
    },
    dark: {
      surface: '#192d2d',
      rail: '#132422',
      raised: '#273c3c',
      ink: '#f2f7ef',
      muted: '#bdceca',
      accent: '#88e3ce',
      action: '#9de2ce',
      onAction: '#102420',
      selected: 'rgba(242, 247, 239, 0.11)',
      lineAlpha: 0.12,
      edgeAlpha: 0.2,
      hoverAlpha: 0.07,
      backdrop: 'linear-gradient(130deg, #101f30, #254552 55%, #16293d)',
      backdropImageUrl: alpineNightUrl,
      backdropExtremes: ['#0a121e', '#254552', '#d8cce8'],
      railAlpha: 0.83,
      panelAlpha: 0.91,
    },
  },
}

export const PRESET_LIST: readonly PresetDefinition[] = [
  PRESETS.graphite,
  PRESETS.apricot,
  PRESETS.alpine,
]

export const FONT_STACKS: Record<FontChoice, string> = {
  system: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  sans: '"Inter", "SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  serif: '"Iowan Old Style", "New York", Georgia, Cambria, "Times New Roman", serif',
  mono: '"SF Mono", ui-monospace, "Cascadia Code", Menlo, Consolas, monospace',
}

const DENSITY_ROWS: Record<Density, number> = {
  tight: 30,
  compact: 34,
  relaxed: 38,
}

export const navigationHeight = (density: Density) =>
  (DENSITY_ROWS[density] ?? DENSITY_ROWS.compact) + 6

type OklchTuple = { l: number; c: number; h: number | undefined }

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function toOklch(input: string, fallback = '#808080'): OklchTuple {
  const parsed = parseColor(input) ?? parseColor(fallback)
  const converted = parsed ? oklch(parsed) : undefined
  if (!converted || !Number.isFinite(converted.l)) {
    return { l: 0.5, c: 0, h: undefined }
  }
  return {
    l: clamp(converted.l, 0, 1),
    c: Number.isFinite(converted.c) ? Math.max(0, converted.c) : 0,
    h: typeof converted.h === 'number' && Number.isFinite(converted.h) ? converted.h : undefined,
  }
}

function fromOklch(color: OklchTuple): string {
  const clamped = clampChroma(
    {
      mode: 'oklch',
      l: clamp(color.l, 0, 1),
      c: Math.max(0, color.c),
      h: color.h,
    },
    'oklch',
  )
  return (formatHex(clamped) ?? '#808080').toLowerCase()
}

function toRgbTriplet(hex: string): [number, number, number] {
  const parsed = parseColor(hex)
  const c = parsed ? rgb(parsed) : undefined
  if (!c) return [128, 128, 128]
  return [
    Math.round(clamp(c.r, 0, 1) * 255),
    Math.round(clamp(c.g, 0, 1) * 255),
    Math.round(clamp(c.b, 0, 1) * 255),
  ]
}

export function hexToRgba(hex: string, alpha: number): string {
  const a = clamp(alpha, 0, 1)
  if (a >= 0.999) return hex
  const [r, g, b] = toRgbTriplet(hex)
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`
}

export function compositeOver(fgHex: string, alpha: number, bgHex: string): string {
  const a = clamp(alpha, 0, 1)
  const [fr, fg, fb] = toRgbTriplet(fgHex)
  const [br, bg, bb] = toRgbTriplet(bgHex)
  const r = Math.round(fr * a + br * (1 - a))
  const g = Math.round(fg * a + bg * (1 - a))
  const b = Math.round(fb * a + bb * (1 - a))
  return `#${[r, g, b].map((v) => clamp(v, 0, 255).toString(16).padStart(2, '0')).join('')}`
}

function mixHex(aHex: string, bHex: string, ratioB: number): string {
  return compositeOver(bHex, ratioB, aHex)
}

export function minContrastAcross(fgHex: string, backgrounds: readonly string[]): number {
  let min = Infinity
  for (const bg of backgrounds) {
    const ratio = wcagContrast(fgHex, bg)
    if (ratio < min) min = ratio
  }
  return Number.isFinite(min) ? min : 1
}

function pickOnColor(bgHex: string, preferredDark = '#111116'): string {
  const light = '#ffffff'
  return wcagContrast(light, bgHex) >= wcagContrast(preferredDark, bgHex) ? light : preferredDark
}

export function solveReadable(
  seedHex: string,
  backgrounds: readonly string[],
  minRatio: number,
  preferDark: boolean,
): string {
  const normalized = fromOklch(toOklch(seedHex))
  if (minContrastAcross(normalized, backgrounds) >= minRatio) {
    return normalized
  }

  const seed = toOklch(normalized)
  const targetPoleL = preferDark ? 0 : 1
  const chromaFactors = [1, 0.85, 0.65, 0.4, 0.2, 0]

  for (const factor of chromaFactors) {
    const c = seed.c * factor
    const poleCandidate = fromOklch({ l: targetPoleL, c, h: seed.h })
    if (minContrastAcross(poleCandidate, backgrounds) < minRatio) {
      continue
    }

    // Binary search closest L to seed.l toward targetPoleL that satisfies minRatio.
    let lo = 0
    let hi = 1
    let best = poleCandidate
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2
      const l = seed.l + (targetPoleL - seed.l) * mid
      const candidate = fromOklch({ l, c, h: seed.h })
      if (minContrastAcross(candidate, backgrounds) >= minRatio) {
        best = candidate
        hi = mid
      } else {
        lo = mid
      }
    }
    return best
  }

  const blackMin = minContrastAcross('#000000', backgrounds)
  const whiteMin = minContrastAcross('#ffffff', backgrounds)
  return blackMin >= whiteMin ? '#000000' : '#ffffff'
}

export function solveAccentPair(
  seedHex: string,
  backgrounds: readonly string[],
  dark: boolean,
  preferredOnDark = '#111116',
): { accent: string; onAccent: string; adjusted: boolean } {
  const normalized = fromOklch(toOklch(seedHex))
  const MIN_SURFACE_CONTRAST = 4.55
  const MIN_ON_CONTRAST = 4.55

  const initialOn = pickOnColor(normalized, preferredOnDark)
  if (
    minContrastAcross(normalized, backgrounds) >= MIN_SURFACE_CONTRAST &&
    wcagContrast(initialOn, normalized) >= MIN_ON_CONTRAST
  ) {
    return { accent: normalized, onAccent: initialOn, adjusted: false }
  }

  const seed = toOklch(normalized)
  const onTarget = dark ? preferredOnDark : '#ffffff'
  const chromaFactors = [1, 0.9, 0.75, 0.55, 0.35, 0]

  for (const factor of chromaFactors) {
    const c = seed.c * factor
    let bestHex: string | null = null
    let bestDistance = Infinity

    const steps = 90
    for (let i = 0; i <= steps; i++) {
      const l = i / steps
      const candidate = fromOklch({ l, c, h: seed.h })
      if (
        minContrastAcross(candidate, backgrounds) >= MIN_SURFACE_CONTRAST &&
        wcagContrast(onTarget, candidate) >= MIN_ON_CONTRAST
      ) {
        const dist = Math.abs(l - seed.l)
        if (dist < bestDistance) {
          bestDistance = dist
          bestHex = candidate
        }
      }
    }

    if (bestHex) {
      return {
        accent: bestHex,
        onAccent: pickOnColor(bestHex, preferredOnDark),
        adjusted: bestHex !== normalized,
      }
    }
  }

  const fallbackAccent = dark ? '#d4d4dc' : '#2c2c34'
  return {
    accent: fallbackAccent,
    onAccent: pickOnColor(fallbackAccent, preferredOnDark),
    adjusted: true,
  }
}

export function resolveAppearance(
  theme: Theme,
  systemDark: boolean,
  systemReducedMotion: boolean,
): ResolvedAppearance {
  const scene = theme.scene
  const imported = theme.imported
  const overrides = scene?.overrides
  const dark = imported
    ? pickOnColor(imported.bg) === '#ffffff'
    : theme.mode === 'system'
      ? systemDark
      : theme.mode === 'dark'
  const reducedMotion = theme.motion === 'system' ? systemReducedMotion : theme.motion === 'reduce'

  const preset = PRESETS[theme.preset] ?? PRESETS.graphite
  const presetVariant = dark ? preset.dark : preset.light

  let railHex: string
  let panelHex: string
  let surfaceHex: string
  let raisedHex: string
  let inkSeed: string
  let mutedSeed: string | null = null
  let accentSeed: string
  let actionSeed: string
  let preferredOnDark = '#111116'
  let linkSeed: string | null = null
  let dangerSeed: string
  let backdropCss: string
  let backdropImageUrl: string | null = null
  let backdropExtremes: readonly string[]
  let railAlpha: number
  let panelAlpha: number
  let lineAlpha: number
  let edgeAlpha: number
  let hoverAlpha: number
  let presetSelectedCss: string | null = null

  if (theme.imported) {
    surfaceHex = panelHex = theme.imported.bg
    railHex = theme.imported.rail ?? surfaceHex
    raisedHex = theme.imported.raised ?? theme.imported.input ?? surfaceHex
    inkSeed = theme.imported.ink ?? presetVariant.ink
    accentSeed = theme.accent ?? theme.imported.accent ?? presetVariant.accent
    actionSeed = accentSeed
    linkSeed = theme.imported.link ?? null
    dangerSeed = theme.imported.danger ?? (dark ? '#ff8a8a' : '#b91c1c')
    backdropCss = `linear-gradient(145deg, ${railHex}, ${panelHex})`
    backdropExtremes = [railHex, panelHex]
    railAlpha = 1
    panelAlpha = 1
    lineAlpha = dark ? 0.16 : 0.12
    edgeAlpha = dark ? 0.28 : 0.22
    hoverAlpha = dark ? 0.09 : 0.06
  } else {
    // Preserve exact approved study colors for built-in presets.
    railHex = presetVariant.rail
    panelHex = presetVariant.surface
    surfaceHex = presetVariant.surface
    raisedHex = presetVariant.raised
    inkSeed = presetVariant.ink
    mutedSeed = presetVariant.muted
    accentSeed = theme.accent ?? presetVariant.accent
    actionSeed = theme.accent ?? presetVariant.action
    preferredOnDark = dark ? presetVariant.onAction : '#111116'
    dangerSeed = dark ? '#ff8e8e' : '#b92028'
    backdropCss = presetVariant.backdrop
    backdropImageUrl = presetVariant.backdropImageUrl ?? null
    backdropExtremes = presetVariant.backdropExtremes
    railAlpha = presetVariant.railAlpha
    panelAlpha = presetVariant.panelAlpha
    lineAlpha = presetVariant.lineAlpha
    edgeAlpha = presetVariant.edgeAlpha
    hoverAlpha = presetVariant.hoverAlpha
    presetSelectedCss = presetVariant.selected
  }

  let effectiveBackdropSamples: string[] = [...backdropExtremes]

  if (!theme.scene && theme.wallpaper.kind === 'none') {
    backdropCss = railHex
    backdropImageUrl = null
    railAlpha = 1
    panelAlpha = 1
    if (!dark && !theme.imported && panelHex === raisedHex && preset.id !== 'graphite') {
      panelHex = mixHex(surfaceHex, railHex, 0.55)
      raisedHex = '#ffffff'
    }
    effectiveBackdropSamples = [railHex]
  } else if (!theme.scene && theme.wallpaper.kind === 'media') {
    backdropImageUrl = null
    railAlpha = 0.78
    panelAlpha = 0.78
  }

  const panelWorstCases = effectiveBackdropSamples.map((bg) =>
    compositeOver(panelHex, panelAlpha, bg),
  )
  const railWorstCases = effectiveBackdropSamples.map((bg) => compositeOver(railHex, railAlpha, bg))

  // The base palette is independent of artwork and opacity.
  const readingSurfaces = [
    ...new Set([surfaceHex, raisedHex, ...panelWorstCases, ...railWorstCases]),
  ]

  const {
    accent,
    onAccent,
    adjusted: accentAdjusted,
  } = imported || theme.accent
    ? { accent: accentSeed, onAccent: pickOnColor(accentSeed), adjusted: false }
    : solveAccentPair(accentSeed, readingSurfaces, dark, preferredOnDark)

  const actionResolved =
    imported?.button && !theme.accent
      ? { accent: imported.button, onAccent: imported.buttonInk ?? pickOnColor(imported.button) }
      : actionSeed === accentSeed
        ? { accent, onAccent }
        : solveAccentPair(actionSeed, readingSurfaces, dark, preferredOnDark)

  const preliminaryInk = solveReadable(inkSeed, readingSurfaces, 7.0, !dark)

  // An imported theme marks the current row like the presets: a lifted surface in light mode
  // and a light ink fill in dark mode, whatever its accent.
  const liftHex = theme.imported ? raisedHex : surfaceHex
  if (theme.imported) {
    presetSelectedCss = dark ? hexToRgba(preliminaryInk, 0.12) : hexToRgba(liftHex, 0.73)
  }
  const selectedTint = mixHex(preliminaryInk, accent, 0.25)
  const fallbackSelectedAlpha = dark ? 0.16 : 0.09
  const usePresetSelected = Boolean(
    presetSelectedCss &&
    (theme.imported || preset.id === 'graphite' || theme.wallpaper.kind !== 'none'),
  )
  const selectedCss = usePresetSelected
    ? presetSelectedCss!
    : hexToRgba(selectedTint, fallbackSelectedAlpha)

  const hoverSurfaces = readingSurfaces.map((bg) => compositeOver(preliminaryInk, hoverAlpha, bg))
  // A light rail can lift its active row. On an opaque sheet the same fill disappears.
  const selectionAlpha = dark ? 0.12 : 0.09
  const controlSurfaces = readingSurfaces.map((bg) =>
    compositeOver(preliminaryInk, selectionAlpha, bg),
  )
  const selectedSurfaces = usePresetSelected
    ? readingSurfaces.map((bg) =>
        dark
          ? compositeOver(preliminaryInk, 0.12, bg)
          : preset.id === 'graphite' && !theme.imported
            ? compositeOver(preliminaryInk, 0.08, bg)
            : compositeOver(liftHex, 0.73, bg),
      )
    : readingSurfaces.map((bg) => compositeOver(selectedTint, fallbackSelectedAlpha, bg))

  const ink =
    overrides?.text ??
    imported?.ink ??
    solveReadable(
      inkSeed,
      [...readingSurfaces, ...hoverSurfaces, ...controlSurfaces, ...selectedSurfaces],
      7.0,
      !dark,
    )

  const resolvedMutedSeed = mutedSeed ?? mixHex(surfaceHex, ink, dark ? 0.68 : 0.64)
  const muted =
    overrides?.secondary ??
    imported?.muted ??
    solveReadable(resolvedMutedSeed, readingSurfaces, 4.55, !dark)

  const link = imported?.link ?? solveReadable(linkSeed ?? accent, readingSurfaces, 4.55, !dark)
  const danger = imported?.danger ?? solveReadable(dangerSeed, readingSurfaces, 4.55, !dark)

  const line = hexToRgba(ink, lineAlpha)
  const edge = hexToRgba(ink, edgeAlpha)
  const hover = imported?.hover ?? hexToRgba(ink, hoverAlpha)
  const ghSoft = hexToRgba(ink, dark ? 0.08 : 0.06)
  const ghTint = mixHex(surfaceHex, accent, dark ? 0.22 : 0.12)
  const ghDots = hexToRgba(ink, dark ? 0.22 : 0.15)

  const railCss = hexToRgba(railHex, railAlpha)
  const panelCss = hexToRgba(panelHex, panelAlpha)

  const sizePx = clamp(Math.round(theme.scale), 12, 18)
  const smPx = Math.max(11, sizePx - 2)
  const rowPx = DENSITY_ROWS[theme.density] ?? DENSITY_ROWS.compact
  const fontStack = FONT_STACKS[theme.font] ?? FONT_STACKS.system
  const motionCss = reducedMotion ? '0ms' : '130ms'

  const tokens: ResolvedTokens = {
    '--rail': railCss,
    '--panel': panelCss,
    '--surface': surfaceHex,
    '--raised': raisedHex,
    '--ink': ink,
    '--muted': muted,
    '--line': line,
    '--hover': hover,
    '--rail-selected': overrides?.selection ?? imported?.selection ?? selectedCss,
    '--selected': hexToRgba(ink, selectionAlpha),
    '--accent': accent,
    '--on-accent': onAccent,
    '--link': link,
    '--danger': danger,
    '--font': fontStack,
    '--size': `${sizePx}px`,
    '--row': `${rowPx}px`,
    '--nav-height': `${navigationHeight(theme.density)}px`,
    '--motion': motionCss,
    '--gh-bg': railHex,
    '--gh-surface': surfaceHex,
    '--gh-ink': ink,
    '--gh-muted': muted,
    '--gh-line': line,
    '--gh-edge': edge,
    '--gh-soft': ghSoft,
    '--gh-action': actionResolved.accent,
    '--gh-on-action': actionResolved.onAccent,
    '--gh-accent': accent,
    '--gh-on-accent': onAccent,
    '--gh-tint': ghTint,
    '--gh-dots': ghDots,
    '--gh-radius': '8px',
    '--gh-fast': motionCss,
    '--gh-body': `${sizePx}px`,
    '--gh-sm': `${smPx}px`,
  }

  const pill = scene?.pill ?? accent
  const rowFill = overrides?.selection ?? imported?.selection ?? ghTint
  const rowInk = overrides?.selection
    ? pickOnColor(rowFill)
    : (imported?.selectionInk ?? (wcagContrast(ink, rowFill) >= 4.5 ? ink : pickOnColor(rowFill)))
  const modelFill =
    overrides?.model ??
    scene?.pill ??
    mixHex(imported?.input ?? raisedHex, ink, dark ? 0.105 : 0.055)
  const style: CSSProperties = {
    ...(tokens as unknown as CSSProperties),
    ...{
      '--panel-edge': imported?.border,
      '--gh-focus-ink': imported?.focus,
      '--sidebar-ink': overrides?.text ?? imported?.railInk ?? ink,
      '--input-ink': overrides?.text ?? imported?.inputInk ?? ink,
      '--input-hint': overrides?.secondary ?? imported?.placeholder ?? muted,
      '--input-edge': imported?.inputBorder,
      '--paint-rail': railHex,
      '--paint-draft': imported?.input ?? raisedHex,
      '--model-fill': modelFill,
      '--model-ink': pickOnColor(modelFill),
      '--row-fill': rowFill,
      '--row-mark': overrides?.selection || imported?.selection ? rowInk : undefined,
      '--row-ink': rowInk,
      '--row-label': imported?.selection || overrides?.selection ? rowInk : muted,
      '--pill': pill,
      '--on-pill': pickOnColor(pill),
      '--pill-tint': mixHex(surfaceHex, pill, dark ? 0.19 : 0.12),
      '--quote': imported?.quote,
    },
    colorScheme: dark ? 'dark' : 'light',
    color: ink,
    fontFamily: fontStack,
    fontSize: `${sizePx}px`,
    isolation: 'isolate',
  }

  return {
    dark,
    reducedMotion,
    tokens,
    style,
    backdropCss,
    backdropImageUrl,
    accentSeed: fromOklch(toOklch(accentSeed)),
    accentAdjusted,
  }
}

export function normalizeHexInput(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = parseColor(trimmed)
  if (!parsed) return null
  const hex = formatHex({ ...parsed, alpha: 1 })
  return hex ? hex.toLowerCase() : null
}
