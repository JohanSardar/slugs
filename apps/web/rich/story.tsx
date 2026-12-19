import { Surface } from '../appearance/Surface.tsx'
import { ArrowUpRight, ChevronLeft, ChevronRight, ImageOff, MoveRight } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Dialog, IconButton } from '@ghoul/ui'
import type { Ref, Stop } from '../../../packages/contracts/index.ts'
import { filePath } from '../client.ts'
import { InlineMarkdown, Markdown } from './markdown.tsx'
import { CiteButton, citable, empty, Frame, Photo, type Cite, type Of } from './parts.tsx'
import { Scene } from './scene.tsx'

function safeUrl(url?: string) {
  if (!url) return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    return { href: parsed.href, host: parsed.hostname.replace(/^www\./, '') }
  } catch {
    return null
  }
}

function Link({ url, children }: { url: string; children: React.ReactNode }) {
  return (
    <a className="rk-rich-link" href={url} target="_blank" rel="noopener noreferrer nofollow">
      {children}
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  )
}

/** Moves between items with the arrow keys, Home and End. */
function roving(count: number, at: number, go: (index: number) => void) {
  return (event: KeyboardEvent) => {
    const keys: Record<string, number> = {
      ArrowRight: at + 1,
      ArrowDown: at + 1,
      ArrowLeft: at - 1,
      ArrowUp: at - 1,
      Home: 0,
      End: count - 1,
    }
    if (!(event.key in keys) || event.target instanceof HTMLAnchorElement) return
    event.preventDefault()
    go((keys[event.key] + count) % count)
  }
}

/** Says that a photo the Rink chose couldn't be opened, where the photo would have been. */
const missing = (
  <p className="rk-photo-missing">
    <ImageOff size={14} aria-hidden="true" /> Photo unavailable
  </p>
)

// ── Story ────────────────────────────────────────────────────────────────────

/** A photo that opens at full size, captioned below like a print. Used for single-photo answers. */
function Figure({
  type,
  image,
  title,
  meta,
  text,
  onReference,
  children,
}: {
  type: 'story' | 'explore'
  image: Ref
  title: string
  meta?: string
  text: string
  onReference: Cite
  children?: React.ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState<Ref>()
  const photo = failed === image ? undefined : image
  return (
    <figure className="rk-rich rk-figure" data-type={type} aria-labelledby={id}>
      <Surface region="card" />
      {photo ? (
        <button
          type="button"
          className="rk-figure-media"
          aria-label={'View photo: ' + title}
          onClick={() => setOpen(true)}
        >
          <Photo image={photo} alt="" onFail={() => setFailed(photo)} />
        </button>
      ) : (
        missing
      )}
      <div className="rk-figure-text rk-rich-row" {...citable(() => onReference(text, title))}>
        <figcaption>
          <h3 className="rk-figure-title" id={id}>
            {title}
          </h3>
          {meta && <small>{meta}</small>}
        </figcaption>
        {children}
      </div>
      <span className="rk-cover-tools">
        <CiteButton name={title} onCite={() => onReference(text, title)} />
      </span>
      {photo && (
        <Dialog open={open} title={title} onClose={() => setOpen(false)}>
          {open && <img className="rk-story-full" src={filePath(photo)} alt={title} />}
        </Dialog>
      )}
    </figure>
  )
}

function Cover({
  image,
  title,
  children,
}: {
  image?: Ref
  title: string
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState<Ref>()
  // A photo that can't be opened gives way to the illustration, with nothing to enlarge.
  const photo = image && failed !== image ? image : undefined
  return (
    <div className="rk-cover" data-art={photo ? 'photo' : 'scene'}>
      {photo ? (
        <>
          <button
            type="button"
            className="rk-cover-media"
            aria-label={'View photo: ' + title}
            onClick={() => setOpen(true)}
          >
            <Photo image={photo} alt="" onFail={() => setFailed(photo)} />
          </button>
          <Dialog open={open} title={title} onClose={() => setOpen(false)}>
            {open && <img className="rk-story-full" src={filePath(photo)} alt={title} />}
          </Dialog>
        </>
      ) : (
        <Scene seed={title} />
      )}
      <div className="rk-cover-text">
        {children}
        {image && !photo && missing}
      </div>
    </div>
  )
}

function stopText(card: Of<'story'>, stop: Stop) {
  return [
    card.title + ' — ' + stop.name + (stop.when ? ' · ' + stop.when : ''),
    stop.detail,
    safeUrl(stop.url)?.href,
  ]
    .filter(Boolean)
    .join('\n')
}

function StopDetail({
  card,
  stop,
  onReference,
}: {
  card: Of<'story'>
  stop: Stop
  onReference: Cite
}) {
  const link = safeUrl(stop.url)
  const text = stopText(card, stop)
  return (
    <div className="rk-stop-detail rk-rich-row" {...citable(() => onReference(text, stop.name))}>
      {stop.image && (
        <Photo className="rk-stop-photo" image={stop.image} alt={stop.name} fallback={missing} />
      )}
      <div className="rk-stop-text">
        <div className="rk-stop-head">
          <p className="rk-stop-eyebrow">
            {stop.name}
            {stop.when && <span> · {stop.when}</span>}
          </p>
          <CiteButton name={stop.name} onCite={() => onReference(text, stop.name)} />
        </div>
        {stop.detail && <Markdown body={stop.detail} />}
        {link && <Link url={link.href}>{link.host}</Link>}
      </div>
    </div>
  )
}

/**
 * Lays the stops out in a row while every name and date fits on one line, and as a list
 * otherwise, so a name never breaks inside a word or runs into an arrow.
 */
function useFlow(content: string) {
  const ref = useRef<HTMLOListElement>(null)
  useLayoutEffect(() => {
    const list = ref.current
    if (!list) return
    let width = -1
    const fit = (measured?: number) => {
      if (measured === width) return
      width = measured ?? -1
      // Trying the row can briefly collapse a tall list and force the chat
      // to scroll. Keep its space until we know which layout fits.
      if (list.dataset.flow === 'column')
        list.style.minHeight = list.getBoundingClientRect().height + 'px'
      list.dataset.flow = 'row'
      const clipped = Array.from(list.querySelectorAll('.rk-stop-name')).some(
        (name) => name.scrollWidth > name.clientWidth + 1,
      )
      if (clipped || list.scrollWidth > list.clientWidth + 1) list.dataset.flow = 'column'
      list.style.removeProperty('min-height')
    }
    fit()
    const observer = new ResizeObserver(([e]) => fit(e.contentRect.width))
    observer.observe(list)
    // Names are measured again once the web fonts have loaded.
    document.fonts?.ready.then(() => fit())
    return () => observer.disconnect()
  }, [content])
  return ref
}

const bodyOf = (card: Of<'story'>) => card.body?.trim() ?? ''

export function Story({ card, onReference }: { card: Of<'story'>; onReference: Cite }) {
  const stops = card.stops ?? []
  const text = [
    card.title,
    card.subtitle,
    bodyOf(card),
    ...stops.map((s) => s.name + (s.when ? ' · ' + s.when : '')),
  ]
    .filter(Boolean)
    .join('\n')
  if (card.image && stops.length === 0)
    return (
      <Figure
        type="story"
        image={card.image}
        title={card.title}
        meta={card.subtitle}
        text={text}
        onReference={onReference}
      >
        {bodyOf(card) && <Markdown body={bodyOf(card)} />}
      </Figure>
    )
  return <Journey card={card} stops={stops} text={text} onReference={onReference} />
}

function Journey({
  card,
  stops,
  text,
  onReference,
}: {
  card: Of<'story'>
  stops: Stop[]
  text: string
  onReference: Cite
}) {
  const id = useId()
  const [open, setOpen] = useState<number | null>(null)
  const [whole, setWhole] = useState(false)
  const flow = useFlow(stops.map((s) => s.name + '\n' + (s.when ?? '')).join('\n'))
  const body = bodyOf(card)
  // A stop opens when it has more to show than its row.
  const opens = (s: Stop) => !!(s.detail?.trim() || s.url || s.image)
  const selected = open === null ? undefined : stops[open]
  return (
    <article
      className="rk-rich"
      data-type="story"
      data-tiles={(stops.length > 0 && stops.every((s) => s.image)) || undefined}
      aria-labelledby={id}
    >
      <Surface region="card" />
      <Cover image={card.image} title={card.title}>
        <h3 className="rk-cover-title" id={id}>
          {card.title}
        </h3>
        {card.subtitle && (
          <p className="rk-cover-meta">
            {card.subtitle.split(/\s+\/\s+/).map((part, index) => (
              <span key={index}>
                {index > 0 && <span className="rk-sep">/</span>}
                {part}
              </span>
            ))}
          </p>
        )}
      </Cover>
      <span className="rk-cover-tools">
        <CiteButton name={card.title} onCite={() => onReference(text, card.title)} />
        {stops.length > 0 && (
          <IconButton
            label={'Open ' + card.title}
            variant="quiet"
            size="small"
            onClick={() => setWhole(true)}
          >
            <ArrowUpRight size={16} />
          </IconButton>
        )}
      </span>
      {body && (
        <div
          className="rk-story-body rk-rich-row"
          {...citable(() => onReference(text, card.title))}
        >
          <Markdown body={body} />
        </div>
      )}
      {stops.length > 0 && (
        <ol ref={flow} className="rk-stops" aria-label={'Stops in ' + card.title}>
          {stops.map((stop, index) => {
            const row = (
              <>
                {stop.image && <Photo className="rk-stop-thumb" image={stop.image} alt="" />}
                <span className="rk-stop-name">
                  <b>{stop.name}</b>
                  {stop.when && <small>{stop.when}</small>}
                </span>
              </>
            )
            return (
              <li key={index} {...citable(() => onReference(stopText(card, stop), stop.name))}>
                {opens(stop) ? (
                  <button
                    type="button"
                    className="rk-stop"
                    aria-expanded={open === index}
                    aria-controls={id + '-stop'}
                    onClick={() => setOpen(open === index ? null : index)}
                  >
                    {row}
                  </button>
                ) : (
                  <span className="rk-stop">{row}</span>
                )}
                {index < stops.length - 1 && (
                  <MoveRight className="rk-stop-arrow" size={18} aria-hidden="true" />
                )}
              </li>
            )
          })}
        </ol>
      )}
      <div id={id + '-stop'} className="rk-stop-region">
        {selected && (
          <StopDetail key={open} card={card} stop={selected} onReference={onReference} />
        )}
      </div>
      <Dialog open={whole} title={card.title} onClose={() => setWhole(false)}>
        {whole && (
          <div className="rk-story-open">
            {card.subtitle && <p className="rk-story-open-meta">{card.subtitle}</p>}
            {body && <Markdown body={body} />}
            {stops.map((stop, index) => (
              <StopDetail key={index} card={card} stop={stop} onReference={onReference} />
            ))}
          </div>
        )}
      </Dialog>
    </article>
  )
}

// ── Explore ──────────────────────────────────────────────────────────────────

type Item = Of<'explore'>['items'][number]

const itemText = (card: Of<'explore'>, item: Item) => {
  const link = safeUrl(item.url)
  return (
    card.title +
    ' — ' +
    item.name +
    (item.when ? ' · ' + item.when : '') +
    (item.detail ? ': ' + item.detail : '') +
    (link ? ' (' + link.href + ')' : '')
  )
}

/** One large picture at a time, with the route below to jump between items. */
function Postcard({ card, onReference }: { card: Of<'explore'>; onReference: Cite }) {
  const [at, go] = useState(0)
  const id = useId()
  const strip = useRef<HTMLDivElement>(null)
  const item = card.items[at]
  const link = safeUrl(item.url)
  const text = itemText(card, item)
  const count = card.items.length
  const step = (delta: number) => go((at + delta + count) % count)
  const move = roving(count, at, (index) => {
    go(index)
    strip.current?.querySelectorAll('button')[index]?.focus()
  })
  return (
    <section className="rk-rich" data-type="explore" data-view="postcard" aria-labelledby={id}>
      <Surface region="card" />
      <h3 className="rk-rich-title" id={id}>
        {card.title}
      </h3>
      <div className="rk-postcard" {...citable(() => onReference(text, item.name))}>
        {item.image ? (
          <Photo
            key={at}
            image={item.image}
            alt={item.name}
            fallback={
              <>
                <Scene seed={item.name} />
                {missing}
              </>
            }
          />
        ) : (
          <Scene seed={item.name} />
        )}
        <div className="rk-postcard-text" aria-live="polite">
          {item.when && <small>{item.when}</small>}
          <h4>{item.name}</h4>
        </div>
        {count > 1 && (
          <nav aria-label={card.title}>
            <IconButton label="Previous" variant="quiet" onClick={() => step(-1)}>
              <ChevronLeft size={20} />
            </IconButton>
            <IconButton label="Next" variant="quiet" onClick={() => step(1)}>
              <ChevronRight size={20} />
            </IconButton>
          </nav>
        )}
      </div>
      {count > 1 && (
        <div className="rk-route" ref={strip} onKeyDown={move} role="group" aria-label={card.title}>
          {card.items.map((x, index) => (
            <button
              key={index}
              type="button"
              {...citable(() => onReference(itemText(card, x), x.name))}
              aria-pressed={at === index}
              tabIndex={at === index ? 0 : -1}
              onClick={() => go(index)}
            >
              {x.name}
            </button>
          ))}
        </div>
      )}
      <div className="rk-route-note rk-rich-row" {...citable(() => onReference(text, item.name))}>
        <div>
          {item.detail && (
            <p>
              <InlineMarkdown text={item.detail} />
            </p>
          )}
          {link && <Link url={link.href}>{link.host}</Link>}
        </div>
        <CiteButton name={item.name} onCite={() => onReference(text, item.name)} />
      </div>
    </section>
  )
}

export function Explore({ card, onReference }: { card: Of<'explore'>; onReference: Cite }) {
  const only = card.items.length === 1 ? card.items[0] : undefined
  if (only?.image) {
    const link = safeUrl(only.url)
    return (
      <Figure
        type="explore"
        image={only.image}
        title={card.title}
        meta={only.when}
        text={itemText(card, only)}
        onReference={onReference}
      >
        {only.name !== card.title && <p className="rk-figure-name">{only.name}</p>}
        {only.detail && (
          <p>
            <InlineMarkdown text={only.detail} />
          </p>
        )}
        {link && <Link url={link.href}>{link.host}</Link>}
      </Figure>
    )
  }
  if (card.items.some((item) => item.image))
    return <Postcard card={card} onReference={onReference} />
  return (
    <Frame type="explore" title={card.title}>
      {card.items.length === 0 ? (
        empty('Nothing to explore.')
      ) : (
        <ul className="rk-explore">
          {card.items.map((item, index) => {
            const link = safeUrl(item.url)
            const text = itemText(card, item)
            return (
              <li
                key={index}
                className="rk-rich-row"
                {...citable(() => onReference(text, item.name))}
              >
                <div className="rk-explore-body">
                  {link ? (
                    <a
                      className="rk-explore-name"
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                    >
                      {item.name}
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="rk-explore-name">{item.name}</span>
                  )}
                  {item.when && <span className="rk-explore-when">{item.when}</span>}
                  {item.detail && (
                    <p className="rk-explore-detail">
                      <InlineMarkdown text={item.detail} />
                    </p>
                  )}
                  {link && <span className="rk-explore-host">{link.host}</span>}
                </div>
                <CiteButton name={item.name} onCite={() => onReference(text, item.name)} />
              </li>
            )
          })}
        </ul>
      )}
    </Frame>
  )
}
