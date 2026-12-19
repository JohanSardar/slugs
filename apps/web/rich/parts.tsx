import { Surface } from '../appearance/Surface.tsx'
import { TextQuote } from 'lucide-react'
import { useId, useState, type MouseEvent, type ReactNode } from 'react'
import { IconButton } from '@ghoul/ui'
import type { Card, Ref } from '../../../packages/contracts/index.ts'
import { filePath } from '../client.ts'

export type Of<T extends Card['type']> = Extract<Card, { type: T }>
export type Cite = (text: string, label: string) => void

/** A row that can be referenced: right-click without a selection, or the revealed quote button. */
export function citable(onReference: () => void) {
  return {
    tabIndex: -1,
    onContextMenu: (event: MouseEvent) => {
      const selected = window.getSelection()
      const message = event.currentTarget.closest('.rk-message, dialog')
      if (
        selected?.containsNode(event.currentTarget, true) &&
        selected.toString().trim() &&
        (!message || message.contains(selected.getRangeAt(0).commonAncestorContainer))
      )
        return
      event.preventDefault()
      event.stopPropagation()
      onReference()
    },
  }
}

export function CiteButton({ name, onCite }: { name: string; onCite: () => void }) {
  return (
    <span className="rk-cite">
      <IconButton label={'Reference ' + name} variant="quiet" size="small" onClick={onCite}>
        <TextQuote size={15} />
      </IconButton>
    </span>
  )
}

export function Frame(props: { type: string; title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="rk-rich" data-type={props.type} aria-labelledby={id}>
      <Surface region="card" />
      <h3 className="rk-rich-title" id={id}>
        {props.title}
      </h3>
      {props.children}
    </section>
  )
}

export const empty = (text: string) => <p className="rk-rich-empty">{text}</p>

/** A Library image. Renders `fallback` and calls `onFail` when the file can't be opened. */
export function Photo(props: {
  image: Ref
  alt: string
  className?: string
  fallback?: ReactNode
  onFail?: () => void
}) {
  const src = filePath(props.image)
  const [failed, setFailed] = useState<string>()
  if (failed === src) return props.fallback ?? null
  return (
    <img
      className={props.className}
      src={src}
      alt={props.alt}
      onLoad={() => setFailed(undefined)}
      onError={() => {
        setFailed(src)
        props.onFail?.()
      }}
    />
  )
}
