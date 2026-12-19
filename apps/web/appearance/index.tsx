import '@ghoul/ui/style.css'
import './appearance.css'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Surface } from './Surface.tsx'
import { Background } from './Background.tsx'
import { useMediaUrl } from './media.ts'
import { resolveAppearance } from './palette.ts'
import { loadStoredTheme, sanitizeTheme, saveStoredTheme, STORAGE_KEY } from './storage.ts'
import type { Theme, UseAppearanceResult } from './types.ts'

export { Appearance } from './Appearance.tsx'
export type { UseAppearanceResult } from './types.ts'

function useMedia(query: string) {
  const list = useMemo(() => matchMedia(query), [query])
  return useSyncExternalStore(
    (notify) => {
      list.addEventListener('change', notify)
      return () => list.removeEventListener('change', notify)
    },
    () => list.matches,
  )
}

export function useAppearance(): UseAppearanceResult {
  const [theme, setThemeState] = useState<Theme>(() => loadStoredTheme())
  const systemDark = useMedia('(prefers-color-scheme: dark)')
  const systemReducedMotion = useMedia('(prefers-reduced-motion: reduce)')

  const setTheme = useCallback((next: Theme | ((prev: Theme) => Theme)) => {
    setThemeState((prev) => {
      const candidate = typeof next === 'function' ? next(prev) : next
      const sanitized = sanitizeTheme(candidate)
      saveStoredTheme(sanitized)
      return sanitized
    })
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
