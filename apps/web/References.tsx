import { profileDetail } from './profile/navigation.ts'
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  CodeXml,
  FileText,
  Image,
  Link2,
  MapPin,
  Quote,
  Trash2,
  X,
} from 'lucide-react'
import type { Citation, Mention, Message } from '../../packages/contracts/index.ts'
import { useApp, filePath } from './client.ts'
import { caption, fileInfo, type Edit, type Token } from './editor.ts'
import { Mark } from './Mark.tsx'
import { useEffect, useId, useRef, useState } from 'react'

const icons = {
  quote: Quote,
  file: FileText,
  image: Image,
  link: Link2,
  calendar: CalendarDays,
  place: MapPin,
  code: CodeXml,
}
export function ReferenceIcon({ token, photo = false }: { token: Token; photo?: boolean }) {
  const { state } = useApp()
  if (token.type === 'mention')
    return <Mark size={16} slug={state.slugs.find((r) => r.id === token.slug)} decorative />
  if (token.type === 'region')
    return photo ? (
      <img src={'data:image/png;base64,' + token.png} alt="" data-region="" />
    ) : (
      <Image size={16} />
    )
  const media = token.type === 'file' ? fileInfo(state, token) : undefined
  if (media?.mime.startsWith('image/') && (!token.icon || token.icon === 'image'))
    return photo ? (
      <img src={filePath(media)} alt="" width={58} height={52} />
    ) : (
      <img src={filePath(media)} alt="" width={22} height={22} />
    )
  const Icon = icons[token.icon ?? token.type]
  return <Icon size={16} />
}
function isPhoto(token: Token, state: ReturnType<typeof useApp>['state']) {
  if (token.type === 'region') return true
  if (token.type !== 'file' || (token.icon && token.icon !== 'image')) return false
  return !!fileInfo(state, token)?.mime.startsWith('image/')
}
/** References in the draft, shown above the text. Each opens the same editor as its inline token. */
export function References({
  edits,
  edit,
  remove,
  open,
}: {
  edits: Edit[]
  edit: (s: Edit) => void
  remove: (s: Edit) => void
  open?: number
}) {
  const { state } = useApp()
  if (!edits.length) return null
  return (
    <div className="rk-refs" role="group" aria-label="References in this message">
      {edits.map((e) => {
        const photo = isPhoto(e.node, state)
        return (
          <div className="rk-ref" data-photo={photo || undefined} key={e.pos}>
            <button
              type="button"
              aria-label={'Edit reference ' + caption(e.node)}
              aria-expanded={open === e.pos}
              onClick={() => edit(e)}
              title={e.node.type === 'quote' ? e.node.text : caption(e.node)}
            >
              <ReferenceIcon token={e.node} photo={photo} />
              {!photo && <span>{caption(e.node)}</span>}
            </button>
            <button
              type="button"
              className="rk-x"
              aria-label={'Remove ' + caption(e.node)}
              title="Remove"
              onClick={() => remove(e)}
            >
              <X size={13} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
export function focusReference(panel: Element) {
  const control = panel.querySelector('input') ?? panel.querySelector<HTMLElement>('[data-done]')
  control?.focus({ preventScroll: true })
}

/**
 * Edits one reference in place, anchored above the composer. Changes apply when it closes:
 * Done, Enter in the label, Escape or a press outside. Remove deletes the reference.
 */
export function EditRef({ item, update }: { item: Edit; update: (next?: Token) => void }) {
  const [node, set] = useState(item.node)
  const { open, goChat, active, state } = useApp()
  const panel = useRef<HTMLDivElement>(null)
  const latest = useRef(node)
  latest.current = node
  const title = useId()
  useEffect(() => {
    const host = panel.current!
    if (!item.inline) focusReference(host)
    function outside(e: PointerEvent) {
      if (!host.contains(e.target as Node)) update(latest.current)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
    // The panel opens once per reference; the parent remounts it for another one.
  }, [])
  if (node.type === 'region') return null
  const source = node.type === 'mention' ? undefined : node
  return (
    <div
      ref={panel}
      className="rk-ref-edit"
      role="group"
      aria-labelledby={title}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          update(node)
        }
      }}
    >
      <div className="rk-ref-head">
        <ReferenceIcon token={node} />
        <strong id={title}>
          {node.type === 'mention'
            ? '@' + node.label
            : node.type === 'file'
              ? caption(node)
              : node.label || 'Quote'}
        </strong>
        {source && (
          <button
            type="button"
            onClick={() => {
              update(node)
              if (source.type === 'file') open('library', source.file + ':' + source.version)
              else
                goChat(
                  state.messages.find((m) => m.id === source.message)?.chat ?? active.id,
                  source.message,
                )
            }}
          >
            Source <ArrowUpRight size={15} />
          </button>
        )}
        <span className="rk-spacer" />
        <button
          type="button"
          aria-label="Remove reference"
          title="Remove reference"
          onClick={() => update()}
        >
          <Trash2 size={15} />
        </button>
        <button type="button" data-done="" onClick={() => update(node)}>
          <Check size={15} />
          Done
        </button>
      </div>
      {node.type === 'mention' ? (
        <p className="rk-ref-excerpt">Sends this message to {node.label}.</p>
      ) : (
        <>
          {node.type === 'quote' && <div className="rk-ref-excerpt">{node.text}</div>}
          <div className="rk-ref-controls">
            <input
              aria-label="Reference label"
              placeholder="Custom label"
              value={node.label ?? ''}
              onChange={(e) => set({ ...node, label: e.target.value || undefined })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  update(node)
                }
              }}
            />
            {Object.entries(icons).map(([k, Icon]) => (
              <button
                key={k}
                type="button"
                title={k[0].toUpperCase() + k.slice(1)}
                aria-label={k + ' icon'}
                aria-pressed={k === (node.icon ?? node.type)}
                onClick={() => set({ ...node, icon: k as Citation['icon'] })}
              >
                <Icon size={16} />
              </button>
            ))}
          </div>
          <textarea
            aria-label="Comment on reference"
            placeholder="Add a comment…"
            rows={1}
            value={node.note ?? ''}
            onChange={(e) => set({ ...node, note: e.target.value || undefined })}
          />
        </>
      )}
    </div>
  )
}
export function MessageBody({ message }: { message: Message }) {
  const { state, goChat, open } = useApp()
  const cites = message.parts.filter(
    (p): p is Citation | Mention =>
      (p.type === 'file' || p.type === 'quote' || p.type === 'mention') && p.at !== undefined,
  )
  let offset = 0
  return (
    <span className="rk-plain">
      {cites.map((c, i) => {
        const until = Math.min(message.body.length, Math.max(offset, c.at ?? offset))
        const text = message.body.slice(offset, until)
        offset = until
        if (c.type === 'mention') {
          // Never mask edited text when it no longer matches the saved annotation.
          const label = '@' + c.label
          const member = state.slugs.find((r) => r.id === c.slug)
          if (!member || !message.body.startsWith(label, until)) return <span key={i}>{text}</span>
          offset += label.length
          return (
            <span key={i}>
              {text}
              <button
                type="button"
                className="rk-token-link"
                data-type="mention"
                onClick={() => open('slug', profileDetail(state.device, c.slug))}
              >
                <ReferenceIcon token={c} />
                <span className="rk-at">@</span>
                {c.label}
              </button>
            </span>
          )
        }
        return (
          <span key={i}>
            {text}
            <button
              type="button"
              className="rk-token-link"
              data-type={c.type}
              title={c.type === 'quote' ? c.text : c.note}
              onClick={() => {
                if (c.type === 'file') open('library', c.file + ':' + c.version)
                else
                  goChat(
                    state.messages.find((m) => m.id === c.message)?.chat ?? message.chat,
                    c.message,
                  )
              }}
            >
              <ReferenceIcon token={c} />
              {caption(c)}
              {c.type === 'file' && c.version > 1 && <small> · Version {c.version}</small>}
            </button>
          </span>
        )
      })}
      {message.body.slice(offset)}
    </span>
  )
}
