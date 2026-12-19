import type { CSSProperties, ReactNode } from 'react'

export type PresetId = 'apricot' | 'graphite' | 'alpine'

export type ColorMode = 'auto' | 'light' | 'dark' | 'system'

export type Density = 'tight' | 'compact' | 'relaxed'

export type FontChoice = 'system' | 'sans' | 'serif' | 'mono'

export type MotionMode = 'system' | 'reduce' | 'full'

export type ImportedTheme = {
  name: string
  bg: string
  railInk?: string
  input?: string
  inputInk?: string
  placeholder?: string
  inputBorder?: string
  selection?: string
  selectionInk?: string
  hover?: string
  button?: string
  buttonInk?: string
  focus?: string
  raised?: string
  muted?: string
  border?: string
  quote?: string
  rail?: string
  ink?: string
  accent?: string
  link?: string
  danger?: string
}

export type WallpaperRef =
  | { kind: 'preset' }
  | { kind: 'none' }
  | {
      kind: 'media'
      id: string
      mediaKind: 'image' | 'video'
      name: string
      mime: string
    }

export type Theme = {
  artwork: Partial<Record<import('./scenes.ts').Region, Extract<WallpaperRef, { kind: 'media' }>>>
  scene: import('./scenes.ts').Scene | null
  preset: PresetId
  trip: 'original' | 'story'
  mode: ColorMode
  accent: string | null
  density: Density
  font: FontChoice
  scale: number
  motion: MotionMode
  wallpaper: WallpaperRef
  wallpaperMotion: boolean
  imported: ImportedTheme | null
}

export type ResolvedTokens = {
  '--rail': string
  '--panel': string
  '--surface': string
  '--raised': string
  '--ink': string
  '--muted': string
  '--line': string
  '--hover': string
  '--selected': string
  '--rail-selected': string
  '--accent': string
  '--on-accent': string
  '--link': string
  '--danger': string
  '--font': string
  '--size': string
  '--row': string
  '--nav-height': string
  '--motion': string
  '--gh-bg': string
  '--gh-surface': string
  '--gh-ink': string
  '--gh-muted': string
  '--gh-line': string
  '--gh-edge': string
  '--gh-soft': string
  '--gh-action': string
  '--gh-on-action': string
  '--gh-accent': string
  '--gh-on-accent': string
  '--gh-tint': string
  '--gh-dots': string
  '--gh-radius': string
  '--gh-fast': string
  '--gh-body': string
  '--gh-sm': string
}

export type ResolvedAppearance = {
  dark: boolean
  reducedMotion: boolean
  tokens: ResolvedTokens
  style: CSSProperties
  backdropCss: string
  backdropImageUrl: string | null
  accentSeed: string
  accentAdjusted: boolean
}

export type UseAppearanceResult = {
  resolved: ResolvedAppearance
  theme: Theme
  setTheme: (next: Theme | ((prev: Theme) => Theme)) => void
  style: CSSProperties
  dark: boolean
  background: ReactNode
  media: import('./Surface.tsx').SceneMedia | null
}

export const DEFAULT_THEME: Theme = {
  preset: 'graphite',
  scene: null,
  artwork: {},
  trip: 'original',
  mode: 'auto',
  accent: null,
  density: 'compact',
  font: 'system',
  scale: 14,
  motion: 'system',
  wallpaper: { kind: 'preset' },
  wallpaperMotion: true,
  imported: null,
}
