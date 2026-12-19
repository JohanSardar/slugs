import { lazy, Suspense, useSyncExternalStore } from 'react'

/**
 * Picture in picture lives outside the Computers panel. Closing the panel,
 * switching views or hiding the tab keeps the floating screen live.
 */
type Floating = { id: string; name: string }
let current: Floating | undefined
let video: HTMLVideoElement | undefined
let canvas: HTMLCanvasElement | undefined
const listeners = new Set<() => void>()
function set(next: Floating | undefined) {
  current = next
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function useFloating() {
  return useSyncExternalStore(subscribe, () => current)
}
export function floatingCanvas() {
  return canvas
}

function elements() {
  if (!video || !canvas) {
    canvas = document.createElement('canvas')
    video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.className = 'rk-computer-float'
    video.setAttribute('aria-hidden', 'true')
    video.srcObject = canvas.captureStream()
    video.addEventListener('leavepictureinpicture', () => set(undefined))
    document.body.append(video)
  }
  return { video, canvas }
}

/** Start from the frame already on screen, then follow the Computer's own feed. */
export async function float(id: string, name: string, source: HTMLCanvasElement) {
  const { video, canvas } = elements()
  if (source.width && source.height) {
    canvas.width = source.width
    canvas.height = source.height
    canvas.getContext('2d', { alpha: false })?.drawImage(source, 0, 0)
  }
  set({ id, name })
  try {
    await video.play()
    await video.requestPictureInPicture()
  } catch (cause) {
    set(undefined)
    throw cause
  }
}

export async function stopFloating() {
  if (video && document.pictureInPictureElement === video) await document.exitPictureInPicture()
  set(undefined)
}

const Feed = lazy(() => import('./FloatingFeed.tsx'))
/** Mounted once by the app. Loads the feed only while a screen floats. */
export function FloatingScreen() {
  const floating = useFloating()
  return floating ? (
    <Suspense fallback={null}>
      <Feed floating={floating} />
    </Suspense>
  ) : null
}
