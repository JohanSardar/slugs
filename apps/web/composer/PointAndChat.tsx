import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Dialog } from '@ghoul/ui'
import { RotateCcw, Scan } from 'lucide-react'
import type { EditorView } from 'prosemirror-view'
import type { Citation, Mention } from '../../../packages/contracts/index.ts'
import { upload, useApp } from '../client.ts'
import { inspectDraft, type Region } from '../editor.ts'
import './point.css'

// Resolve local images only on Send. Pin each successful upload in the draft
// so a retry submits the same file version, even if another attachment fails.
export async function attachRegions(
  view: EditorView,
  draft: ReturnType<typeof inspectDraft>,
  chat: string,
  rink: string,
) {
  // Mark unconfirmed selections before sending. Older local drafts need an ID too.
  const pending = view.state.tr
  for (const { node, pos } of draft.edits) {
    if (node.type === 'region' && node.uploaded === undefined)
      pending.setNodeAttribute(pos, 'value', {
        ...node,
        uploadId: node.uploadId ?? crypto.randomUUID(),
        uploaded: null,
      })
  }
  if (pending.docChanged) {
    view.dispatch(pending.setMeta('addToHistory', false))
    draft = inspectDraft(view.state.doc)
  }
  const sent = view.state.tr
  const parts: (Citation | Mention)[] = []
  for (const [i, part] of draft.parts.entries()) {
    if (part.type !== 'region') {
      parts.push(part)
      continue
    }
    let uploaded = part.uploaded
    if (!uploaded) {
      const bytes = Uint8Array.from(atob(part.png), (c) => c.charCodeAt(0))
      const file = new File([bytes], part.label + '.png', { type: 'image/png' })
      uploaded = await upload(file, chat, rink, { upload: part.uploadId })
    }
    parts.push({ type: 'file', ...uploaded, label: part.label, icon: 'image', at: part.at })
    if (part.uploaded || view.isDestroyed) continue
    // The person can still type, replace a selection or switch conversations.
    const { node, pos } = draft.inline[i]
    const live = inspectDraft(view.state.doc).edits.find((edit) => edit.node === node)
    if (!live) continue
    const value = { ...node, uploaded }
    sent.setNodeAttribute(pos, 'value', value)
    view.dispatch(
      view.state.tr.setNodeAttribute(live.pos, 'value', value).setMeta('addToHistory', false),
    )
  }
  return { parts, snapshot: sent.doc }
}

export async function pickRegion(device: string) {
  const result = await window.rinkieDesktop?.selectRegion?.(device)
  if (result === 'cancelled') return
  if (result === 'denied')
    throw Error(
      'Allow Rinkie in System Settings → Privacy & Security → Screen & System Audio Recording, then try again.',
    )
  if (!result || result === 'unavailable')
    throw Error('Couldn’t select an area. Check the connection and try again.')
  const image = new Image()
  image.src = 'data:image/png;base64,' + result.png
  await image.decode()
  return image
}

type Point = { x: number; y: number }
export function PointAndChat({
  chat,
  start,
  previous,
  close,
  apply,
}: {
  chat: string
  start?: HTMLImageElement
  previous?: Region
  close(): void
  apply(region: Region): void
}) {
  const { state } = useApp()
  const [image, setImage] = useState(start)
  const [point, mark] = useState<Point>()
  const [error, fail] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const panel = useRef<HTMLButtonElement>(null)
  // Paint the actual outgoing pixels, with the study's contrasting double ring.
  useLayoutEffect(() => {
    const c = canvas.current
    if (!c || !image) return
    const ctx = c.getContext('2d')
    if (!ctx) return fail('Couldn’t preview the selection. Try selecting it again.')
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.drawImage(image, 0, 0)
    if (!point) return
    const width = Math.min(
      Math.max(2, c.width / 205, c.height / 205),
      Math.min(c.width, c.height) / 16,
    )
    for (const [radius, color] of [
      [6, '#11284a'],
      [5, 'white'],
    ] as const) {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.arc(point.x, point.y, radius * width, 0, Math.PI * 2)
      ctx.stroke()
    }
  }, [image, point])
  async function retake() {
    fail('')
    try {
      const next = await pickRegion(state.device)
      if (!next) return
      mark(undefined)
      setImage(next)
      requestAnimationFrame(() => panel.current?.focus())
    } catch (e) {
      fail((e as Error).message)
    }
  }
  function add() {
    if (!canvas.current) return close()
    const png = canvas.current.getContext('2d') && canvas.current.toDataURL().split(',')[1]
    if (!png) return fail('Couldn’t prepare the selection. Try selecting it again.')
    apply({
      type: 'region',
      label: point ? 'Marked area' : 'Screen selection',
      png,
      uploadId: crypto.randomUUID(),
    })
  }
  return (
    <Dialog title="Point and Chat" open onClose={close}>
      <div className="rk-point">
        {image ? (
          <>
            <p>Click to mark a spot or use the arrow keys.</p>
            <button
              type="button"
              ref={panel}
              aria-label="Mark a spot in the selection"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                mark(
                  e.detail
                    ? {
                        x: ((e.clientX - r.left) * image.width) / r.width,
                        y: ((e.clientY - r.top) * image.height) / r.height,
                      }
                    : (point ?? { x: image.width / 2, y: image.height / 2 }),
                )
              }}
              onKeyDown={(e) => {
                const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
                const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
                if (!dx && !dy) return
                e.preventDefault()
                const step = e.shiftKey ? 1 : Math.max(image.width, image.height) / 100
                mark({
                  x: Math.max(0, Math.min(image.width, (point?.x ?? image.width / 2) + dx * step)),
                  y: Math.max(
                    0,
                    Math.min(image.height, (point?.y ?? image.height / 2) + dy * step),
                  ),
                })
              }}
            >
              <canvas ref={canvas} width={image.width} height={image.height} />
            </button>
          </>
        ) : (
          previous && <img src={'data:image/png;base64,' + previous.png} alt={previous.label} />
        )}
        <div className="rk-point-tools">
          {window.rinkieDesktop?.selectRegion && (
            <Button size="small" variant="quiet" onClick={retake}>
              <Scan size={15} data-region-picker="" /> Retake
            </Button>
          )}
          {image && (
            <Button
              size="small"
              variant="quiet"
              disabled={!point}
              onClick={() => {
                mark(undefined)
                panel.current?.focus()
              }}
            >
              <RotateCcw size={14} /> Clear mark
            </Button>
          )}
          <small role="status">
            {point && image
              ? `${Math.round((100 * point.x) / image.width)}% across, ${Math.round((100 * point.y) / image.height)}% down`
              : image && `${image.width} × ${image.height}`}
          </small>
        </div>
        <p>
          {!image && previous?.uploaded
            ? 'Saved in the Library for '
            : !image && previous?.uploaded === null
              ? 'Library upload not confirmed for '
              : 'Stays on this Mac until you send to '}
          <strong>{chat}</strong>.
        </p>
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        {image && (
          <Button variant="quiet" onClick={close}>
            Cancel
          </Button>
        )}
        <Button onClick={add}>
          {!image ? 'Done' : previous ? 'Replace in draft' : 'Add to draft'}
        </Button>
      </footer>
    </Dialog>
  )
}
