import type { KeyboardEvent } from 'react'

/** Scroll the strip, and nothing around it, until the tab is fully visible. */
export function reveal(strip: HTMLElement, tab: Element | null) {
  if (!tab) return
  const outer = strip.getBoundingClientRect()
  const inner = tab.getBoundingClientRect()
  // Round outward for WebKit’s whole-pixel scroll positions.
  strip.scrollLeft +=
    Math.floor(Math.min(0, inner.left - outer.left)) +
    Math.ceil(Math.max(0, inner.right - outer.right))
}

// Each position opens a view. Leave modified shortcuts to the browser or app.
export function moveInStrip(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
  const list = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
  const index = list.indexOf(event.target as HTMLButtonElement)
  if (index < 0) return
  const target = {
    ArrowLeft: (index - 1 + list.length) % list.length,
    ArrowRight: (index + 1) % list.length,
    Home: 0,
    End: list.length - 1,
  }[event.key]
  if (typeof target !== 'number') return
  event.preventDefault()
  list[target].focus({ preventScroll: true })
  list[target].click()
}
