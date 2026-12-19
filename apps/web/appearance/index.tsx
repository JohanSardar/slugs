import '@ghoul/ui/style.css'
import './appearance.css'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Surface } from './Surface.tsx'
import { Background } from './Background.tsx'
import { useMediaUrl } from './media.ts'
import { resolveAppearance } from './palette.ts'
import { loadStoredTheme, sanitizeTheme, saveStoredTheme, STORAGE_KEY } from './storage.ts'
import type { Theme, UseAppearanceResult } from './types.ts'

export { Appearance } from './Appearance.tsx'
export type { AppearanceProps } from './Appearance.tsx'
export { DEFAULT_THEME } from './types.ts'
export type {
  ColorMode,
  Density,
  FontChoice,
  ImportedTheme,
  MotionMode,
  PresetId,
  ResolvedAppearance,
  ResolvedTokens,
  Theme,
  UseAppearanceResult,
  WallpaperRef,
} from './types.ts'
export { PRESETS, PRESET_LIST, resolveAppearance } from './palette.ts'
export { parseVsCodeTheme } from './vscode.ts'
export type { VsCodeImportResult } from './vscode.ts'

function readMediaMatch(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia(query).matches
}

export function useAppearance(): UseAppearanceResult {
  const [theme, setThemeState] = useState<Theme>(() => loadStoredTheme())
  const [systemDark, setSystemDark] = useState(() => readMediaMatch('(prefers-color-scheme: dark)'))
  const [systemReducedMotion, setSystemReducedMotion] = useState(() =>
    readMediaMatch('(prefers-reduced-motion: reduce)'),
  )

  const setTheme = useCallback((next: Theme | ((prev: Theme) => Theme)) => {
    setThemeState((prev) => {
      const candidate = typeof next === 'function' ? next(prev) : next
      const sanitized = sanitizeTheme(candidate)
      saveStoredTheme(sanitized)
      return sanitized
    })
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return
    }
    const darkMq = window.matchMedia('(prefers-color-scheme: dark)')
    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onDarkChange = () => setSystemDark(darkMq.matches)
    const onMotionChange = () => setSystemReducedMotion(motionMq.matches)
    darkMq.addEventListener('change', onDarkChange)
    motionMq.addEventListener('change', onMotionChange)
    return () => {
      darkMq.removeEventListener('change', onDarkChange)
      motionMq.removeEventListener('change', onMotionChange)
    }
  }, [])

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (
        event.storageArea === window.localStorage &&
        (event.key === STORAGE_KEY || event.key === null)
      )
        setThemeState(loadStoredTheme())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  const wallpaperMediaKind = theme.wallpaper.kind === 'media' ? theme.wallpaper.mediaKind : null
  const mediaUrl = useMediaUrl(theme.wallpaper.kind === 'media' ? theme.wallpaper.id : undefined)

  const resolved = useMemo(
    () => resolveAppearance(theme, systemDark, systemReducedMotion),
    [theme, systemDark, systemReducedMotion],
  )

  const animateVideo = !resolved.reducedMotion && theme.wallpaperMotion

  const background = useMemo(
    () => (
      <Background
        backdropCss={resolved.backdropCss}
        backdropImageUrl={resolved.backdropImageUrl}
        mediaUrl={mediaUrl}
        mediaKind={wallpaperMediaKind}
        animateVideo={animateVideo}
      />
    ),
    [resolved.backdropCss, resolved.backdropImageUrl, mediaUrl, wallpaperMediaKind, animateVideo],
  )

  return {
    theme,
    setTheme,
    resolved,
    style: resolved.style,
    dark: resolved.dark,
    background:
      theme.scene && theme.scene.layers.window.source !== 'through' ? (
        <Surface region="window" />
      ) : (
        background
      ),
    media: theme.scene
      ? {
          scene: theme.scene,
          artwork: theme.artwork,
          url: mediaUrl,
          kind: wallpaperMediaKind,
          playing: animateVideo,
        }
      : null,
  }
}
