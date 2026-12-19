import { ExternalLink, Maximize2, Minimize2 } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Button, Dialog, IconButton } from '@ghoul/ui'
import ghoul from '@ghoul/ui/style.css?inline'
import { Surface } from '../appearance/Surface.tsx'
import type { Of } from './parts.tsx'
import { runtime, type FrameMessage } from './runtime.ts'

const tokens = [
  'bg surface ink muted line edge soft action on-action accent on-accent tint track',
  'radius radius-large body sm focus-ink',
]
  .join(' ')
  .split(' ')
  .map((name) => '--gh-' + name)

/** The workspace's current colors and type, as a stylesheet for the frame. */
function themeOf(host: HTMLElement) {
  const style = getComputedStyle(host)
  const values = tokens
    .map((name) => [name, style.getPropertyValue(name).trim()])
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}:${value}`)
  const scheme = style.colorScheme
  const theme = `:root{color-scheme:${scheme};--gh-font:${style.fontFamily};${values.join(';')}}`
  return { scheme, theme }
}

// Defaults only. :where() gives each rule no weight, so any style in the page wins.
const defaults = `
:where(html){-webkit-text-size-adjust:100%}
:where(*,*::before,*::after){box-sizing:border-box}
:where(body){margin:0;color:var(--gh-ink);background:transparent;font:var(--gh-body)/1.5 var(--gh-font),system-ui,sans-serif;accent-color:var(--gh-accent);overflow-wrap:break-word}
:where(img,svg,canvas,video){max-width:100%}
:where(h1,h2,h3,h4){line-height:1.25;letter-spacing:-.015em;font-weight:620;margin:1.2em 0 .4em}
:where(h1){font-size:1.6em}:where(h2){font-size:1.25em}:where(h3,h4){font-size:1.05em}
:where(body > :first-child){margin-top:0}
:where(a){color:var(--gh-accent)}
:where(button,input,select,textarea){font:inherit;color:inherit}
:where(button){min-height:32px;padding:5px 12px;border:0;border-radius:var(--gh-radius);background:var(--gh-soft);font-weight:500;cursor:pointer}
:where(button:hover:enabled){background:color-mix(in srgb,var(--gh-soft),var(--gh-ink) 7%)}
:where(button:disabled){opacity:.5;cursor:default}
:where(input:not([type=range],[type=checkbox],[type=radio],[type=color]),select,textarea){min-height:32px;padding:5px 10px;border:1px solid var(--gh-edge);border-radius:var(--gh-radius);background:var(--gh-surface);max-width:100%}
:where(:focus-visible){outline:2px solid var(--gh-focus-ink);outline-offset:-2px}
:where(table){border-collapse:collapse}:where(th,td){padding:6px 12px 6px 0;text-align:start;border-bottom:1px solid var(--gh-line)}
:where(hr){border:0;border-top:1px solid var(--gh-line)}
[data-rinkie-picking],[data-rinkie-picking] *{cursor:crosshair!important}
[data-rinkie-pick]{background-color:color-mix(in srgb,var(--gh-accent) 14%,transparent)!important;box-shadow:0 0 0 3px color-mix(in srgb,var(--gh-accent) 14%,transparent)!important;border-radius:3px}
@media (prefers-reduced-motion:reduce){*{animation-duration:.01ms!important;transition-duration:.01ms!important}}
`

const pageOf = (html: string, theme: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
  `<style>${ghoul}${defaults}</style><style id="rinkie-theme">${theme}</style>` +
  // A closing tag inside the source text would end the element early.
  `<script>(${runtime.toString().replaceAll('</', '<\\/')})()</script>` +
  // The runtime cannot reach into a shadow root that the parser creates.
  html.replace(/shadowrootmode/gi, 'data-shadow')

/** Scrolls whatever contains the frame to a position inside it. */
function reveal(frame: HTMLElement, top: number) {
  let scroller = frame.parentElement
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
    scroller = scroller.parentElement
  const inset = 64
  scroller?.scrollBy({
    top: frame.getBoundingClientRect().top + top - scroller.getBoundingClientRect().top - inset,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  })
}

// A conversation scrolled back into view starts at its last height, so nothing jumps.
const heights = new Map<string, number>()

/**
 * HTML that runs in an isolated frame: its own origin, no session and no network.
 * The height follows the content. `fill` is the height for a page that sizes itself
 * from its window, such as a game that covers the screen.
 */
export function InlineHtml({
  html,
  title,
  fill = 520,
  inert,
  picking = false,
  onPick,
  onEscape,
}: {
  html: string
  title: string
  fill?: number
  /** A picture of the page rather than a working one. */
  inert?: boolean
  picking?: boolean
  onPick?(pick: Extract<FrameMessage, { rinkie: 'pick' }>): void
  onEscape?(): void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [size, setSize] = useState({ height: heights.get(html) ?? 0, fills: false })
  const [smooth, setSmooth] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [link, setLink] = useState('')
  const alive = useRef(false)
  const on = useRef({ html, onPick, onEscape })
  on.current = { html, onPick, onEscape }

  useLayoutEffect(() => {
    const host = frame.current!
    const post = (message: unknown) => host.contentWindow?.postMessage(message, '*')
    const receive = (event: MessageEvent<FrameMessage>) => {
      if (event.source !== host.contentWindow || typeof event.data?.rinkie !== 'string') return
      const message = event.data
      if (message.rinkie === 'ready') {
        const { scheme, theme } = themeOf(host)
        post({ scheme, page: pageOf(on.current.html, theme) })
      } else if (message.rinkie === 'load') {
        // A page that tried to leave is blocked and no longer answers.
        alive.current = false
        post({ ping: true })
        setTimeout(() => setFailed(!alive.current), 1500)
      } else if (message.rinkie === 'alive') {
        alive.current = true
        setFailed(false)
      } else if (message.rinkie === 'height') {
        const height = Number(message.height)
        if (!Number.isFinite(height)) return
        // A page as tall as the starting height is following its window, not its content.
        const follows = !heights.has(on.current.html) && height === message.window
        const fills = message.fills || follows
        if (!fills) heights.set(on.current.html, height)
        setSize({ height, fills })
        // The first height settles at once. Later changes come from using the page.
        requestAnimationFrame(() => setSmooth(true))
      } else if (message.rinkie === 'download') {
        // Only a press in the page can start a download.
        if (!navigator.userActivation.isActive || !(message.blob instanceof Blob)) return
        const anchor = document.createElement('a')
        anchor.href = URL.createObjectURL(message.blob)
        anchor.download = String(message.name)
        anchor.click()
        setTimeout(() => URL.revokeObjectURL(anchor.href), 60_000)
      } else if (message.rinkie === 'link') {
        if (navigator.userActivation.isActive && /^https?:\/\//i.test(message.href))
          setLink(message.href)
      } else if (message.rinkie === 'scroll') reveal(host, Number(message.top))
      else if (message.rinkie === 'pick') on.current.onPick?.(message)
      else if (message.rinkie === 'escape') on.current.onEscape?.()
    }
    window.addEventListener('message', receive)
    // Appearance changes arrive without restarting the page.
    const app = host.closest('.rk-app')
    const observer = new MutationObserver(() => post(themeOf(host)))
    if (app) observer.observe(app, { attributeFilter: ['style', 'class', 'data-ghoul'] })
    return () => {
      window.removeEventListener('message', receive)
      observer.disconnect()
    }
  }, [attempt])

  // New source for the same card restarts the page.
  const shown = useRef(html)
  useEffect(() => {
    if (shown.current === html) return
    shown.current = html
    setAttempt((n) => n + 1)
  }, [html])
  useEffect(() => {
    frame.current?.contentWindow?.postMessage({ pick: picking }, '*')
  }, [picking])

  const height = inert || size.fills ? fill : size.height
  return (
    <div
      className="rk-html-body"
      data-smooth={smooth || undefined}
      data-waiting={!size.height || undefined}
      style={{ '--rk-html-height': (height || 160) + 'px' } as CSSProperties}
    >
      <iframe
        key={attempt}
        ref={frame}
        src="/frame"
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        loading="lazy"
        tabIndex={inert ? -1 : undefined}
        inert={inert}
      />
      {failed && (
        <p className="rk-rich-empty" role="alert">
          This page isn’t running.{' '}
          <Button
            variant="quiet"
            size="small"
            onClick={() => {
              setFailed(false)
              setAttempt((n) => n + 1)
            }}
          >
            Start again
          </Button>
        </p>
      )}
      <Dialog open={!!link} title="Open this link?" onClose={() => setLink('')}>
        <p className="rk-html-link">{link}</p>
        <footer>
          <Button variant="quiet" onClick={() => setLink('')}>
            Cancel
          </Button>
          <Button
            variant="solid"
            onClick={() => {
              window.open(link, '_blank', 'noopener,noreferrer')
              setLink('')
            }}
          >
            <ExternalLink size={15} aria-hidden />
            Open
          </Button>
        </footer>
      </Dialog>
    </div>
  )
}

export function Html({ card }: { card: Of<'html'> }) {
  const id = useId()
  const section = useRef<HTMLElement>(null)
  const [large, setLarge] = useState(false)
  const toggle = (next: boolean) => {
    const el = section.current
    if (!el) return
    // The top layer keeps the same frame, so a game or form carries on where it was.
    if (next) {
      el.popover = 'manual'
      el.showPopover()
    } else if (el.popover) {
      el.hidePopover()
      el.popover = null
    }
    setLarge(next)
  }
  useEffect(() => {
    if (!large) return
    const leave = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      toggle(false)
    }
    document.addEventListener('keydown', leave, true)
    return () => document.removeEventListener('keydown', leave, true)
  }, [large])
  const label = large ? 'Back to the chat' : 'Open larger'
  return (
    <section
      ref={section}
      className="rk-rich"
      data-type="html"
      data-large={large || undefined}
      aria-labelledby={id}
    >
      <Surface region="card" />
      <header className="rk-html-head">
        <h3 className="rk-rich-title" id={id}>
          {card.title}
        </h3>
        <IconButton
          label={label}
          title={label}
          variant="quiet"
          size="small"
          onClick={() => toggle(!large)}
        >
          {large ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </IconButton>
      </header>
      <InlineHtml
        html={card.html}
        title={card.title}
        fill={large ? Math.max(320, window.innerHeight - 110) : 520}
        onEscape={() => toggle(false)}
      />
    </section>
  )
}
