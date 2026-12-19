import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Play } from 'lucide-react'
import type { LibraryFile, Ref } from '../../../packages/contracts/index.ts'
import { filePath, useApp } from '../client.ts'
import { AudioPlayer } from '../rich/index.tsx'
import { MarkdownPage, useText } from './content.tsx'
import { displayName, isDocument, isHtml, kindOf, typeLabel } from './kinds.ts'
import { KindIcon } from './KindIcon.tsx'
import { Page } from './Page.tsx'
import './library.css'

/** An inline file reference. Images and video show the content; anything else is a compact row. */
export function Attachment({ value }: { value: Ref & { at?: number } }) {
  const app = useApp()
  const [broken, setBroken] = useState(false)
  const [loaded, setLoaded] = useState<{ src: string; ratio?: number }>()
  const row = app.state.files.find((f) => f.file === value.file && f.version === value.version)
  const open = () => app.open('library', value.file + ':' + value.version)
  const kind = row ? kindOf(row) : 'other'
  const name = row ? displayName(row) : 'File'
  const version = value.version > 1 ? `Version ${value.version}` : ''

  if (row && !broken && (kind === 'image' || kind === 'video')) {
    const media = { src: filePath(value), onError: () => setBroken(true) }
    return (
      <button
        type="button"
        className="rk-att-media"
        style={{ '--ratio': loaded?.ratio } as CSSProperties}
        onClick={open}
        title="Open in Library"
      >
        <span className="rk-att-frame" data-loading={loaded?.src !== media.src || undefined}>
          {kind === 'image' ? (
            <img
              {...media}
              alt={name}
              loading="lazy"
              onLoad={({ currentTarget: image }) => {
                setLoaded({
                  src: media.src,
                  ratio: image.naturalHeight ? image.naturalWidth / image.naturalHeight : undefined,
                })
              }}
            />
          ) : (
            <video
              {...media}
              preload="metadata"
              muted
              playsInline
              aria-hidden
              onLoadedMetadata={() => setLoaded({ src: media.src })}
            />
          )}
        </span>
        {kind === 'video' && (
          <span className="rk-att-caption">
            <Play size={14} aria-hidden />
            <span className="rk-att-name">{name}</span>
          </span>
        )}
      </button>
    )
  }
  if (!row)
    return (
      <span className="rk-att-row">
        <KindIcon kind={kind} />
        <span className="rk-att-name">File unavailable</span>
        <span className="rk-att-meta">Version {value.version}</span>
      </span>
    )
  if (kind === 'audio') return <AudioPlayer file={value} label={name} />
  // A file named inside the sentence stays a line. One that is the result shows its page.
  if (isDocument(row) && value.at === undefined)
    return <PageCard row={row} name={name} onOpen={open} />
  return (
    <button type="button" className="rk-att-row" onClick={open} title="Open in Library">
      <KindIcon kind={kind} />
      <span className="rk-att-name">{name}</span>
      <span className="rk-att-meta">{[typeLabel(row), version].filter(Boolean).join(' · ')}</span>
    </button>
  )
}

/** The top of a page with its title. Its text loads once the card is near the screen. */
function PageCard({ row, name, onOpen }: { row: LibraryFile; name: string; onOpen(): void }) {
  const card = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const { value, error } = useText(near ? row : undefined)
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        setNear(true)
      },
      { rootMargin: '400px' },
    )
    observer.observe(card.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={card} className="rk-att-page">
      <div className="rk-att-page-view" aria-hidden="true" inert>
        {value === undefined ? (
          <p className="rk-lib-note">{error ? 'Preview unavailable' : 'Opening…'}</p>
        ) : (
          <div>
            {isHtml(row) ? (
              <Page source={value} title={name} fill={560} inert />
            ) : (
              <MarkdownPage text={value} />
            )}
          </div>
        )}
      </div>
      <button type="button" className="rk-att-page-open" onClick={onOpen} title="Open page">
        <KindIcon kind="markdown" size={18} />
        <span>
          <span className="rk-att-name">{name}</span>
          <small>{row.version > 1 ? `Page · Version ${row.version}` : 'Page'}</small>
        </span>
      </button>
    </div>
  )
}

export const isImage = (files: LibraryFile[], ref: Ref) => {
  const row = files.find((f) => f.file === ref.file && f.version === ref.version)
  return !!row && kindOf(row) === 'image'
}

/** Adjacent photos share one block, so the request and earlier answers stay in view. */
export function Photos({ values }: { values: Ref[] }) {
  return (
    <div className="rk-att-run">
      {values.map((v, i) => (
        <Attachment key={i} value={v} />
      ))}
    </div>
  )
}
