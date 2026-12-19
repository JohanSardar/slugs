import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { ActionMenu, Button, Dialog, IconButton } from '@ghoul/ui'
import type { ActionMenuItem } from '@ghoul/ui'
import {
  Code,
  Download,
  ExternalLink,
  Files,
  History,
  Link2,
  MessageCircle,
  Paperclip,
  PenLine,
  RotateCcw,
  Share,
  Share2,
  X,
} from 'lucide-react'
import type { LibraryFile } from '../../../packages/contracts/index.ts'
import { RequestError, describe, filePath, post, upload, useApp } from '../client.ts'
import { AudioPlayer } from '../rich/index.tsx'
import { KindIcon } from './KindIcon.tsx'
import { ReplyBar, ReplyField, useFileChat } from './Reply.tsx'
import { Diff, Markdown, Table, useObjectUrl, useText } from './content.tsx'
import { Page } from './Page.tsx'
import { isOffice, Office } from './office.tsx'
import {
  displayName,
  exactTime,
  extension,
  isDocument,
  isHtml,
  isText,
  kindOf,
  size,
  typeLabel,
  when,
  type Entry,
} from './kinds.ts'

type Mode = 'preview' | 'page' | 'edit' | 'compare'
type FrameProps = Pick<ComponentProps<typeof Page>, 'picking' | 'onPick' | 'onEscape'>
type Picked = { text: string; top: number; left: number; width: number }

export function download(row: LibraryFile) {
  const link = document.createElement('a')
  link.href = filePath(row)
  link.download = row.name
  link.click()
}

/** Opens this exact version in a Rinkie window. It works only for people with access here. */
const fileLink = (row: LibraryFile) =>
  location.origin +
  '/?' +
  new URLSearchParams({ panel: 'library', detail: `${row.file}:${row.version}:page` }) +
  '#' +
  encodeURIComponent(row.chat)

export function FileView({
  positions,
  entry,
  removed,
  onDirty,
  version,
  preview,
  onSelect,
  menu,
  onBack,
  onVersion,
  onAttach,
}: {
  positions: Map<string, number>
  entry: Entry
  removed: boolean
  onDirty(entry?: Entry): void
  version: number | undefined
  preview?: boolean
  onSelect?(detail: string): void
  menu(row: LibraryFile): ActionMenuItem[]
  onBack(): void
  onVersion(version: number): void
  onAttach(row: LibraryFile, selection?: string): void
}) {
  const app = useApp()
  const row = entry.versions.find((v) => v.version === version) ?? entry.latest
  // Keep the editor on its starting version even if another device replaces the file.
  const [start, setStart] = useState<{ row: LibraryFile; latest: number }>()
  const missing = removed || (version !== undefined && row.version !== version)
  const kind = kindOf(start?.row ?? row)
  const text = isText(kind)
  const html = isHtml(row)
  const doc = isDocument(row)
  const prose = kind === 'markdown' || kind === 'text'
  const canCompare = entry.versions.length > 1 && (text || kind === 'image')
  const [mode, setMode] = useState<Mode>(preview && html ? 'page' : 'preview')
  const [commenting, setCommenting] = useState(false)
  const [pick, setPick] = useState<Picked | null>(null)
  const talk = useFileChat(row)
  const [draft, setDraft] = useState<string | null>(null)
  const [conflict, setConflict] = useState('')
  const [review, setReview] = useState(false)
  const [saving, setSaving] = useState(false)
  const attempt = useRef<{ text: string; upload: string } | null>(null)
  const liveDraft = useRef(draft)
  liveDraft.current = draft
  const [problem, setProblem] = useState('')
  const [discard, setDiscard] = useState<(() => void) | null>(null)
  const [selection, setSelection] = useState('')
  const [against, setAgainst] = useState<number>()
  const docRef = useRef<HTMLDivElement>(null)
  const isLatest = row.version === entry.latest.version
  const dirty = mode === 'edit' && draft !== null
  useLayoutEffect(() => {
    if (!dirty) return
    onDirty(entry)
    return () => onDirty()
  }, [dirty, entry, onDirty])

  // Leave edit mode only after the person agrees to drop unsaved text.
  const leave = (next: () => void) => {
    if (!dirty) return next()
    setDiscard(() => next)
  }
  const switchMode = (next: Mode) =>
    leave(() => {
      attempt.current = null
      setMode(next)
      setDraft(null)
      setConflict('')
      setStart(next === 'edit' ? { row, latest: entry.latest.version } : undefined)
      setProblem('')
    })

  useEffect(() => {
    if (mode !== 'preview') return
    const read = () => {
      const s = document.getSelection()
      const box = docRef.current
      if (!s || s.isCollapsed || !box || !box.contains(s.anchorNode) || !box.contains(s.focusNode))
        return setSelection('')
      setSelection(s.toString().trim())
    }
    document.addEventListener('selectionchange', read)
    return () => document.removeEventListener('selectionchange', read)
  }, [mode])
  useEffect(() => setSelection(''), [row.file, row.version, mode])
  useEffect(() => {
    if (!canCompare && mode === 'compare') setMode(html ? 'page' : 'preview')
    if (!text && mode === 'edit') setMode('preview')
    if (!html && mode === 'page') setMode('preview')
  }, [canCompare, text, html, mode])

  const home: Mode = html ? 'page' : 'preview'
  const source = mode === 'edit' && start ? start.row : row
  const page = mode === 'page' && html
  const detail = `${source.file}:${version ?? source.version}${page ? ':page' : ''}`
  useLayoutEffect(() => {
    onSelect?.(detail)
  }, [detail, onSelect])
  const content = useText(text && !missing ? source : undefined)
  const other = canCompare
    ? (entry.versions.find((v) => v.version === against && v.version !== row.version) ??
      entry.versions.filter((v) => v.version < row.version).at(-1) ??
      entry.versions.find((v) => v.version > row.version))
    : undefined
  const otherText = useText(mode === 'compare' && text ? other : undefined)
  const latestText = useText(review && !removed ? entry.latest : undefined)

  function downloadDraft() {
    if (draft === null) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([draft], { type: source.mime }))
    link.download = entry.name
    link.click()
    URL.revokeObjectURL(link.href)
  }

  async function save(base = start?.latest) {
    if (draft === null || base === undefined) return
    // Compare at Save so typing and undoing an edit still retries the same request.
    if (start && base !== start.latest) {
      setStart({ ...start, latest: base })
      attempt.current = null
    }
    if (attempt.current?.text !== draft)
      attempt.current = { text: draft, upload: crypto.randomUUID() }
    const sent = attempt.current
    setConflict('')
    setSaving(true)
    setProblem('')
    try {
      const body = new File([draft], entry.name, { type: source.mime || 'text/plain' })
      const saved = await upload(body, entry.chat, entry.rink, {
        upload: sent.upload,
        base: { file: entry.file, version: base },
      })
      const state = await app.refresh()
      if (attempt.current !== sent || liveDraft.current !== draft) return
      // A delayed success can arrive after another window deleted the saved
      // version. Only dismiss the draft when its replacement is still there.
      if (!state) {
        setProblem(`Saved version ${saved.version}. Reconnect to check it in your Library.`)
        return
      }
      if (!state.files.some((f) => f.file === saved.file && f.version === saved.version)) return
      attempt.current = null
      setDiscard(null)
      setDraft(null)
      setStart(undefined)
      setMode(home)
      onVersion(saved.version)
    } catch (cause) {
      if (attempt.current !== sent || liveDraft.current !== draft) return
      if (cause instanceof RequestError && cause.status === 409) {
        setConflict(cause.message)
        void app.refresh().catch(() => {})
      } else
        setProblem(
          cause instanceof TypeError ? 'Save not confirmed. Try saving again.' : describe(cause),
        )
    } finally {
      setSaving(false)
    }
  }

  async function restore() {
    setProblem('')
    try {
      const saved = await post<{ file: string; version: number }>(
        'files/' + encodeURIComponent(entry.file) + '/restore',
        { version: row.version, base: entry.latest.version },
      )
      await app.refresh()
      onVersion(saved.version)
      app.toast(`Restored version ${row.version} as version ${saved.version}`)
    } catch (cause) {
      setProblem(
        cause instanceof TypeError
          ? 'Restore not confirmed. Check the latest version and try again.'
          : describe(cause),
      )
    }
  }

  const name = displayName(row)
  const reading = !missing && (mode === 'preview' || mode === 'page')
  const ready = reading && (!text || content.value !== undefined)
  useLayoutEffect(() => {
    if (!ready) return
    const box = docRef.current!
    const top = positions.get(detail) ?? 0
    box.scrollTop = top
    // Office previews and isolated pages can finish rendering after the reader mounts.
    const observer = new MutationObserver(() => {
      box.scrollTop = top
      if (box.scrollTop >= top) observer.disconnect()
    })
    if (box.scrollTop < top)
      observer.observe(box, { childList: true, subtree: true, attributes: true })
    const remember = () => {
      observer.disconnect()
      positions.set(detail, box.scrollTop)
    }
    box.addEventListener('scroll', remember)
    return () => {
      observer.disconnect()
      box.removeEventListener('scroll', remember)
    }
  }, [ready, positions, detail])
  const canComment = reading && doc && !!talk.chat && (mode === 'page' || kind === 'markdown')
  useEffect(() => {
    if (!canComment) setCommenting(false)
  }, [canComment])
  useEffect(() => {
    if (!commenting) setPick(null)
  }, [commenting])

  /** Places the comment field under a part of the page. */
  function pickAt(text: string, rect: { left: number; bottom: number; width: number }) {
    const box = docRef.current
    if (!box || !text.trim()) return
    const frame = box.getBoundingClientRect()
    setPick({
      text: text.trim(),
      top: rect.bottom - frame.top + box.scrollTop + 6,
      left: rect.left - frame.left,
      width: rect.width,
    })
  }
  function comment() {
    if (commenting) return setCommenting(false)
    setCommenting(true)
    const range = document.getSelection()
    if (selection && range?.rangeCount)
      pickAt(selection, range.getRangeAt(0).getBoundingClientRect())
  }
  useEffect(() => {
    const leave = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('dialog[open],:popover-open') || document.fullscreenElement) return
      event.preventDefault()
      if (commenting) setCommenting(false)
      else leaveRef.current()
    }
    document.addEventListener('keydown', leave)
    return () => document.removeEventListener('keydown', leave)
  }, [commenting])
  const leaveRef = useRef(() => {})
  leaveRef.current = () => (mode === 'preview' || mode === 'page' ? leave(onBack) : undefined)

  const share: ActionMenuItem[] = [
    {
      label: 'Copy link',
      icon: <Link2 />,
      description: 'Opens on your own devices',
      onSelect: () =>
        void navigator.clipboard.writeText(fileLink(row)).then(
          () => app.toast('Link copied'),
          () => app.toast('Clipboard unavailable.'),
        ),
    },
    { label: 'Download', icon: <Download />, onSelect: () => download(source) },
  ]
  if (typeof navigator.share === 'function')
    share.push({
      label: 'Send a copy…',
      icon: <Share2 />,
      onSelect: async () => {
        try {
          const blob = await (await fetch(filePath(row), { credentials: 'same-origin' })).blob()
          const files = [new File([blob], row.name, { type: row.mime })]
          if (!navigator.canShare?.({ files }))
            return app.toast('This device can’t share this kind of file. Download it instead.')
          await navigator.share({ files, title: name })
        } catch (cause) {
          if ((cause as Error).name !== 'AbortError') app.toast(describe(cause))
        }
      },
    })

  type MenuItem = ComponentProps<typeof ActionMenu>['items'][number]
  const more: MenuItem[] = []
  if (!missing) {
    more.push({
      label: selection ? 'Attach selection to chat' : 'Attach to chat',
      icon: <Paperclip />,
      onSelect: () => onAttach(row, selection || undefined),
    })
    if (html)
      more.push(
        mode === 'page'
          ? { label: 'View source', icon: <Code />, onSelect: () => switchMode('preview') }
          : { label: 'View page', icon: <Files />, onSelect: () => switchMode('page') },
      )
    if (text) more.push({ label: 'Edit', icon: <PenLine />, onSelect: () => switchMode('edit') })
    if (entry.versions.length > 1)
      more.push({
        label: 'Versions',
        icon: <History />,
        detail: `${row.version} of ${entry.versions.length}`,
        panel: [...entry.versions].reverse().map((v) => ({
          label: `Version ${v.version}${v.version === entry.latest.version ? ' · Latest' : ''}`,
          selected: v.version === row.version,
          detail: when(v.created),
          onSelect: () =>
            leave(() => {
              setProblem('')
              onVersion(v.version)
            }),
        })),
      })
    if (canCompare)
      more.push({
        label: 'Compare versions',
        icon: <Files />,
        onSelect: () => switchMode('compare'),
      })
    if (!new URLSearchParams(location.search).get('panel'))
      more.push({
        label: 'Open in new window',
        icon: <ExternalLink />,
        onSelect: () => window.open(fileLink(row), '_blank', 'popup,noopener,width=840,height=760'),
      })
    more.push(...menu(source).map((item, i) => (i ? item : { ...item, separator: true })))
  }

  const editValue = draft ?? content.value ?? ''

  return (
    <div className="rk-lib-view rk-reader" data-mode={mode}>
      <header className="rk-reader-bar">
        <div className="rk-reader-title">
          <KindIcon kind={doc ? 'markdown' : kind} size={15} />
          <h2 title={row.name}>{name}</h2>
          {!missing && (
            <time
              data-older={!isLatest || undefined}
              dateTime={row.created}
              title={exactTime(row.created)}
            >
              {isLatest ? (
                when(row.created)
              ) : (
                <>
                  <span className="rk-reader-word">Version </span>
                  <span className="rk-reader-short">v</span>
                  {row.version}
                </>
              )}
            </time>
          )}
        </div>
        <div className="rk-reader-actions">
          {removed ? (
            <Button size="small" variant="quiet" onClick={downloadDraft}>
              <Download size={15} aria-hidden />
              Download edits
            </Button>
          ) : mode === 'edit' ? (
            <>
              <Button size="small" variant="quiet" onClick={() => switchMode(home)}>
                Cancel
              </Button>
              <Button
                size="small"
                variant="solid"
                title={`Save as version ${(start?.latest ?? entry.latest.version) + 1}`}
                disabled={draft === null || draft === content.value || !!conflict || saving}
                onClick={() => save()}
              >
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </>
          ) : (
            <>
              {mode === 'compare' && (
                <Button size="small" variant="quiet" onClick={() => switchMode(home)}>
                  Done
                </Button>
              )}
              {reading && !isLatest && (
                <Button
                  size="small"
                  variant="quiet"
                  aria-label={`Restore version ${row.version}`}
                  title={`Save version ${row.version} again as the latest version`}
                  onClick={restore}
                >
                  <RotateCcw size={14} aria-hidden />
                  <span className="rk-reader-word">Restore</span>
                </Button>
              )}
              {canComment && (
                <Button
                  size="small"
                  variant="quiet"
                  aria-label={commenting ? 'Stop commenting' : 'Comment'}
                  aria-pressed={commenting}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={comment}
                >
                  <MessageCircle size={15} aria-hidden />
                  <span className="rk-reader-word">{commenting ? 'Commenting' : 'Comment'}</span>
                </Button>
              )}
              {!missing && (
                <ActionMenu
                  label="Share"
                  size="small"
                  iconOnly={false}
                  align="end"
                  trigger={
                    <>
                      <Share size={15} aria-hidden />
                      <span className="rk-reader-word">Share</span>
                    </>
                  }
                  items={share}
                />
              )}
              {more.length > 0 && (
                <span onPointerDown={(event) => event.preventDefault()}>
                  <ActionMenu
                    label={`More for ${name}`}
                    trigger={<More />}
                    items={more}
                    size="small"
                    align="end"
                  />
                </span>
              )}
            </>
          )}
          <IconButton
            label={`Close ${name}`}
            title="Close"
            variant="quiet"
            size="small"
            onClick={() => leave(onBack)}
          >
            <X size={16} aria-hidden />
          </IconButton>
        </div>
      </header>
      <div className="rk-reader-notes">
        {removed && (
          <p className="rk-lib-problem" role="alert">
            This file is no longer in your Library. Download or copy your edits before leaving.
          </p>
        )}
        {!removed && problem && (
          <p className="rk-lib-problem" role="alert">
            {problem}
          </p>
        )}
        {!removed && conflict && mode === 'edit' && (
          <div className="rk-lib-problem rk-lib-conflict" role="alert">
            <span>Your text is still here. {conflict}</span>
            <Button size="small" variant="quiet" onClick={() => setReview(true)}>
              Review changes
            </Button>
          </div>
        )}
        {commenting && !pick && (
          <p className="rk-reader-hint" role="status">
            Choose a part of the page to comment on
          </p>
        )}
      </div>
      <div
        className="rk-lib-doc"
        ref={docRef}
        data-mode={mode}
        data-kind={doc ? 'document' : kind}
        data-commenting={(commenting && mode === 'preview') || undefined}
        onClickCapture={(event) => {
          if (!commenting || mode !== 'preview') return
          const block = blockOf(event.target, docRef.current)
          if (!block) return
          event.preventDefault()
          event.stopPropagation()
          pickAt(block.innerText, block.getBoundingClientRect())
        }}
        onKeyDown={(event) => {
          if (!commenting || (event.key !== 'Enter' && event.key !== ' ')) return
          const block = blockOf(event.target, docRef.current)
          if (block !== event.target) return
          event.preventDefault()
          pickAt(block!.innerText, block!.getBoundingClientRect())
        }}
      >
        {missing && !removed ? (
          <Notice title={`Version ${version} is not available`}>
            <Button size="small" variant="quiet" onClick={() => onVersion(entry.latest.version)}>
              Show the latest version
            </Button>
          </Notice>
        ) : mode === 'compare' && other ? (
          kind === 'image' ? (
            <ImageCompare a={row} b={other} />
          ) : (
            <>
              <CompareHeading row={row} other={other} items={entry.versions} onPick={setAgainst} />
              <Loading
                state={[content, otherText]}
                render={() => {
                  const [older, newer] =
                    other.version < row.version
                      ? [otherText.value!, content.value!]
                      : [content.value!, otherText.value!]
                  return <Diff before={older} after={newer} wrap={prose} />
                }}
              />
            </>
          )
        ) : mode === 'edit' ? (
          <Loading
            state={removed ? [] : [content]}
            render={() => (
              <textarea
                className="rk-lib-editor"
                data-prose={prose || undefined}
                readOnly={removed}
                aria-label={removed ? `Unsaved text for ${entry.name}` : `Edit ${entry.name}`}
                spellCheck={kind === 'markdown' || kind === 'text'}
                value={editValue}
                onChange={(event) =>
                  setDraft(event.target.value === content.value ? null : event.target.value)
                }
                onSelect={(event) => {
                  const t = event.currentTarget
                  setSelection(t.value.slice(t.selectionStart, t.selectionEnd).trim())
                }}
              />
            )}
          />
        ) : (
          <Preview
            row={row}
            isLatest={isLatest}
            previous={entry.versions.findLast((v) => v.version < row.version && v.bytes > 0)}
            onVersion={onVersion}
            text={content}
            page={page}
            picking={commenting}
            onEscape={() => (commenting ? setCommenting(false) : leaveRef.current())}
            onPick={(at) => {
              const frame = docRef.current?.querySelector('iframe')?.getBoundingClientRect()
              if (frame)
                pickAt(at.text, {
                  left: frame.left + at.left,
                  bottom: frame.top + at.top + at.height,
                  width: at.width,
                })
            }}
          />
        )}
        {pick && (
          <div
            className="rk-reader-comment"
            key={pick.top + pick.text}
            style={{ top: pick.top, '--at': pick.left + 'px' } as CSSProperties}
          >
            <ReplyField
              label="Add a comment"
              autoFocus
              onCancel={() => setPick(null)}
              onSend={async (body) => {
                const sent = await talk.send(body, pick.text)
                if (sent) setCommenting(false)
                return sent
              }}
            />
          </div>
        )}
      </div>
      {reading && talk.chat && (
        <ReplyBar talk={talk} label={doc ? 'Ask about this page…' : 'Ask about this file…'} />
      )}
      {review && !removed && draft !== null && (
        <Dialog
          open
          title={`Your text and version ${entry.latest.version}`}
          onClose={() => setReview(false)}
        >
          <Loading
            state={[latestText]}
            render={() => <Diff before={latestText.value!} after={draft} wrap={prose} />}
          />
          <footer>
            <Button variant="quiet" onClick={() => setReview(false)}>
              Keep editing
            </Button>
            <Button
              variant="solid"
              disabled={saving || latestText.value === undefined}
              onClick={() => {
                setReview(false)
                void save(entry.latest.version)
              }}
            >
              Save as version {entry.latest.version + 1}
            </Button>
          </footer>
        </Dialog>
      )}
      <Dialog open={discard !== null} title="Discard your edits?" onClose={() => setDiscard(null)}>
        <p>
          {removed ? (
            'These edits haven’t been saved.'
          ) : (
            <>Discarding this draft of {entry.name} leaves saved versions in the Library.</>
          )}
        </p>
        <footer>
          <Button variant="quiet" onClick={() => setDiscard(null)}>
            {removed ? 'Keep draft' : 'Keep editing'}
          </Button>
          <Button
            variant="solid"
            onClick={() => {
              const next = discard
              setDiscard(null)
              attempt.current = null
              setDraft(null)
              setConflict('')
              setStart(undefined)
              setMode(home)
              next?.()
            }}
          >
            Discard
          </Button>
        </footer>
      </Dialog>
    </div>
  )
}

export const More = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
    <circle cx="3.5" cy="8" r="1.25" />
    <circle cx="8" cy="8" r="1.25" />
    <circle cx="12.5" cy="8" r="1.25" />
  </svg>
)

export function sourceMessage(app: ReturnType<typeof useApp>, row: LibraryFile) {
  const refs = (exact: boolean) =>
    app.state.messages.find(
      (m) =>
        m.chat === row.chat &&
        m.parts.some(
          (p) => p.type === 'file' && p.file === row.file && (!exact || p.version === row.version),
        ),
    )
  return (refs(true) ?? refs(false))?.id
}

function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rk-lib-notice">
      <p className="rk-lib-notice-title">{title}</p>
      {children}
    </div>
  )
}

function Loading({
  state,
  render,
}: {
  state: { value?: string; error?: string; retry(): void }[]
  render(): ReactNode
}) {
  const failed = state.find((s) => s.error)
  if (failed)
    return (
      <Notice title={failed.error!}>
        <Button size="small" variant="quiet" onClick={() => state.forEach((s) => s.retry())}>
          Try again
        </Button>
      </Notice>
    )
  if (state.some((s) => s.value === undefined))
    return (
      <p className="rk-lib-note" aria-live="polite">
        Opening…
      </p>
    )
  return <>{render()}</>
}

/** The part of a Markdown page that a comment is about. */
function blockOf(target: EventTarget | null, root: HTMLElement | null) {
  const page = root?.querySelector('.rk-lib-md')
  if (!(target instanceof HTMLElement) || !page?.contains(target) || target === page) return null
  return target.closest<HTMLElement>('.rk-lib-md :is(li, tr), .rk-lib-md > *')
}

function Preview({
  row,
  isLatest,
  previous,
  onVersion,
  text,
  page,
  ...frame
}: {
  row: LibraryFile
  isLatest: boolean
  /** The last version before this one that has content. */
  previous?: LibraryFile
  onVersion(version: number): void
  text: { value?: string; error?: string; retry(): void }
  page: boolean
} & FrameProps) {
  const kind = kindOf(row)
  const src = filePath(row)
  if (row.bytes === 0 && previous)
    return (
      <Notice title={`This ${isLatest ? 'latest ' : ''}version is empty.`}>
        <Button size="small" variant="quiet" onClick={() => onVersion(previous.version)}>
          <History size={14} aria-hidden />
          Open previous version (v{previous.version})
        </Button>
      </Notice>
    )
  if (kind === 'image') return <img className="rk-lib-image" src={src} alt={row.name} />
  if (kind === 'video')
    return <video className="rk-lib-media" src={src} controls preload="metadata" playsInline />
  if (kind === 'audio')
    return (
      <div className="rk-lib-audio">
        <AudioPlayer file={row} label={displayName(row)} />
      </div>
    )
  if (kind === 'pdf') return <Pdf row={row} />
  if (kind === 'other' && isOffice(row.name)) return <Office row={row} />
  if (kind === 'other')
    return (
      <Notice title={`${typeLabel(row)} files can’t be previewed here`}>
        <Button size="small" variant="quiet" onClick={() => download(row)}>
          <Download size={14} aria-hidden />
          Download {size(row.bytes)}
        </Button>
      </Notice>
    )
  return (
    <Loading
      state={[text]}
      render={() => {
        const value = text.value!
        if (!value.trim()) return <p className="rk-lib-note">This file is empty.</p>
        if (page)
          return (
            <Page
              key={row.version}
              source={value}
              title={displayName(row)}
              fill={Math.max(360, window.innerHeight - 170)}
              {...frame}
            />
          )
        if (kind === 'markdown') return <Markdown text={value} pickable={frame.picking} />
        if (kind === 'table') return <Table text={value} tab={extension(row.name) === 'tsv'} />
        return (
          <pre className="rk-lib-code" data-wrap={kind === 'text'}>
            <code>{value}</code>
          </pre>
        )
      }}
    />
  )
}

function Pdf({ row }: { row: LibraryFile }) {
  const url = useObjectUrl(row, 'application/pdf')
  if (url.error)
    return (
      <Notice title={url.error}>
        <Button size="small" variant="quiet" onClick={url.retry}>
          Try again
        </Button>
      </Notice>
    )
  if (!url.value) return <p className="rk-lib-note">Opening…</p>
  return <iframe className="rk-lib-pdf" src={url.value} title={row.name} />
}

function CompareHeading({
  row,
  other,
  items,
  onPick,
}: {
  row: LibraryFile
  other: LibraryFile
  items: LibraryFile[]
  onPick(version: number): void
}) {
  const choices = items
    .filter((v) => v.version !== row.version)
    .reverse()
    .map((v) => ({
      label: `Version ${v.version}`,
      selected: v.version === other.version,
      detail: when(v.created),
      onSelect: () => onPick(v.version),
    }))
  return (
    <div className="rk-lib-compare-head">
      <span>Version {row.version} compared with</span>
      {choices.length > 1 ? (
        <ActionMenu
          label="Compare with version"
          size="small"
          trigger={`Version ${other.version}`}
          items={choices}
        />
      ) : (
        <span>version {other.version}</span>
      )}
    </div>
  )
}

function ImageCompare({ a, b }: { a: LibraryFile; b: LibraryFile }) {
  const [older, newer] = a.version < b.version ? [a, b] : [b, a]
  return (
    <div className="rk-lib-image-compare">
      {[older, newer].map((v) => (
        <figure key={v.version}>
          <img src={filePath(v)} alt={`${v.name}, version ${v.version}`} />
          <figcaption>
            Version {v.version} · {when(v.created)}
          </figcaption>
        </figure>
      ))}
    </div>
  )
}
