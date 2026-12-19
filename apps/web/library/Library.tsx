import { rinkNameById } from '../profile/types.ts'
import { conversationKind } from '../conversationKind.ts'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react'
import { ActionMenu, Button, Dialog, IconButton, TextField } from '@ghoul/ui'
import type { ActionMenuItem } from '@ghoul/ui'
import {
  ArrowLeft,
  Download,
  File as FileIcon,
  Folder,
  FolderInput,
  LayoutGrid,
  List,
  LoaderCircle,
  MessageSquare,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { Chat } from '../../../packages/contracts/index.ts'
import { api, describe, filePath, RequestError, upload, useApp } from '../client.ts'
import { FileView, More, download, sourceMessage } from './FileView.tsx'
import {
  displayName,
  entries,
  kindOf,
  libraryType,
  newestFirst,
  when,
  type Entry,
} from './kinds.ts'
import { KindIcon } from './KindIcon.tsx'
import { useLibraryAttachment } from './CopyDialog.tsx'
import { emptyFilters, SearchFilters, useSearch } from './Search.tsx'
import { usePlace } from '../workspaces/place.tsx'
import { SearchField } from '../SearchField.tsx'
import './library.css'

type Target = { file: string; version?: number; preview?: boolean }
type Pending = {
  key: string
  file: File
  folder: string
  chat: string
  rink: string
  error?: string
}
type Editing = { kind: 'rename' | 'move'; entry: Entry } | null
type Plan = { files: File[]; chat: Chat; rink: string; folder: string }

function parseTarget(id?: string): Target | null {
  if (!id) return null
  const [file, value, mode] = id.split(':')
  const version = Number(value)
  if (!Number.isSafeInteger(version) || version < 1) return mode === 'page' ? null : { file }
  return { file, version, preview: mode === 'page' }
}

// Window-local navigation only. Resolve every file against the live, authorized
// list on return. Never keep file contents, previews or pending edits here.
type LibraryLocation = {
  target?: Target | null
  folder?: string | null
  filters?: typeof emptyFilters
  query?: string
  gallery?: boolean
  category?: string
  expanded?: boolean
  limits?: Record<string, number>
  top?: number
  positions: Map<string, number>
}
const locations = new Map<string, LibraryLocation>()

/** A detached preview names the exact saved version as file:version:page. */
type LibraryProps = {
  id?: string
  rink?: string
  onSelect?(detail?: string): void
}
export function Library(props: LibraryProps) {
  const { person, current, all } = usePlace()
  const scope = JSON.stringify([all.device, person, current.id, props.rink])
  return <LibraryPanel key={scope + (props.id ?? '')} {...props} scope={scope} />
}

function LibraryPanel({ id, rink, onSelect, scope }: LibraryProps & { scope: string }) {
  const app = useApp()
  const { attach, dialog } = useLibraryAttachment()
  const [saved] = useState<LibraryLocation>(() => locations.get(scope) ?? { positions: new Map() })
  const [filters, setFilters] = useState(saved.filters ?? emptyFilters)
  const all = useMemo(
    () => entries(rink ? app.state.files.filter((f) => f.rink === rink) : app.state.files),
    [app.state.files, rink],
  )
  const [target, setTarget] = useState(() => {
    if (id) return parseTarget(id)
    return saved.target && all.has(saved.target.file) ? saved.target : null
  })
  const [folder, setFolder] = useState(saved.folder ?? null)
  const [query, setQuery] = useState(saved.query ?? '')
  const [pending, setPending] = useState<Pending[]>([])
  const [editing, setEditing] = useState<Editing>(null)
  const [deleting, setDeleting] = useState<{ entry: Entry; version: number }>()
  const [dirty, setDirty] = useState<Entry>()
  const [drag, setDrag] = useState(false)
  const [plan, setPlan] = useState<Plan | null>(null)
  const depth = useRef(0)
  const library = useRef<HTMLDivElement>(null)
  const origin = useRef<HTMLButtonElement | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    Object.assign(saved, { folder, query, filters })
    locations.set(scope, saved)
  }, [scope, saved, folder, query, filters])

  const folders = useMemo(() => {
    const map = new Map<string, Entry[]>()
    for (const entry of all.values())
      if (entry.folder) map.set(entry.folder, [...(map.get(entry.folder) ?? []), entry])
    return [...map].sort(([a], [b]) => a.localeCompare(b))
  }, [all])

  useEffect(() => {
    if (folder && !folders.some(([name]) => name === folder)) setFolder(null)
  }, [folder, folders])

  async function send(item: Pending) {
    setPending((list) => list.map((p) => (p.key === item.key ? { ...p, error: undefined } : p)))
    try {
      await upload(item.file, item.chat, item.rink, { upload: item.key, folder: item.folder })
      await app.refresh()
      setPending((list) => list.filter((p) => p.key !== item.key))
    } catch (cause) {
      const error = cause instanceof TypeError ? 'Upload not confirmed' : describe(cause)
      setPending((list) => list.map((p) => (p.key === item.key ? { ...p, error } : p)))
    }
  }
  // Uploads from a Rink's Library go to the open conversation when that Rink is in it, else to its main chat.
  function destinationFor(owner: string) {
    return !rink || app.active.members.includes(owner)
      ? app.active
      : app.state.chats.find((c) => c.kind === 'main' && c.members.includes(owner))
  }
  function add(files: FileList | File[]) {
    const list = [...files]
    if (!list.length) return
    const owner = rink ?? app.rink.id
    const destination = destinationFor(owner)
    if (!destination) return app.toast('Open this Rink’s conversation to upload a file.')
    const plan: Plan = {
      files: list,
      chat: destination,
      rink: owner,
      folder: target ? '' : (folder ?? ''),
    }
    // A Rink's Library can save into a conversation that isn't on screen or that others share.
    const elsewhere =
      destination.id !== app.active.id ||
      destination.members.length !== 1 ||
      destination.members[0] !== owner
    if (rink && elsewhere) setPlan(plan)
    else start(plan)
  }
  function start(plan: Plan) {
    const items = plan.files.map((file) => ({
      chat: plan.chat.id,
      rink: plan.rink,
      key: crypto.randomUUID(),
      file,
      folder: plan.folder,
    }))
    setPending((list) => [...items, ...list])
    if (target) setTarget(null)
    items.forEach(send)
  }

  async function change(
    entry: Entry,
    changes: { name?: string; folder?: string; pinned?: boolean },
  ) {
    try {
      await api('files/' + encodeURIComponent(entry.file), 'PATCH', changes)
      await app.refresh()
      return true
    } catch (cause) {
      app.toast(describe(cause))
      return false
    }
  }

  function menu(entry: Entry, inList: boolean, row = entry.latest): ActionMenuItem[] {
    const chat = app.state.chats.find((c) => c.id === entry.chat)
    const items: ActionMenuItem[] = [
      {
        label: entry.pinned ? 'Unpin' : 'Pin',
        icon: entry.pinned ? <PinOff /> : <Pin />,
        onSelect: () => change(entry, { pinned: !entry.pinned }),
      },
      {
        label: 'Rename…',
        icon: <Pencil />,
        onSelect: () => setEditing({ kind: 'rename', entry }),
      },
      {
        label: 'Move to folder…',
        icon: <FolderInput />,
        onSelect: () => setEditing({ kind: 'move', entry }),
      },
    ]
    if (inList)
      items.push(
        {
          label: 'Attach to chat',
          icon: <Paperclip />,
          onSelect: () => attach(row),
        },
        { label: 'Download', icon: <Download />, onSelect: () => download(row) },
      )
    if (chat)
      items.push({
        label: 'Open conversation',
        icon: <MessageSquare />,
        onSelect: () => app.goChat(chat.id, sourceMessage(app, row)),
      })
    if (
      chat &&
      chat.kind !== 'group' &&
      chat.members.length === 1 &&
      chat.members[0] === entry.rink
    )
      items.push({
        label: 'Delete file…',
        icon: <Trash2 />,
        separator: true,
        onSelect: () => setDeleting({ entry, version: row.version }),
      })
    return items
  }

  const isFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')
  const dropProps = {
    onDragEnter: (event: DragEvent) => {
      if (!isFiles(event)) return
      depth.current++
      setDrag(true)
    },
    onDragOver: (event: DragEvent) => {
      if (!isFiles(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: (event: DragEvent) => {
      if (!isFiles(event)) return
      depth.current = Math.max(0, depth.current - 1)
      if (!depth.current) setDrag(false)
    },
    onDrop: (event: DragEvent) => {
      if (!isFiles(event)) return
      event.preventDefault()
      depth.current = 0
      setDrag(false)
      add(event.dataTransfer.files)
    },
  }

  const current = target && all.get(target.file)
  // A deletion on another device must not take unsaved edits with it.
  const opened = current ?? (dirty?.file === target?.file ? dirty : undefined)
  const unavailable = !!target && !current
  // Keep focus in the Library if deletion removed the menu trigger or editor controls.
  function recoverFocus() {
    if (document.activeElement === document.body)
      library.current
        ?.querySelector<HTMLElement>('.rk-lib-editor, .rk-lib-notice button, input[type="search"]')
        ?.focus()
  }
  useEffect(() => {
    if (unavailable && !deleting) recoverFocus()
  }, [unavailable, deleting])
  const select = useCallback(
    (detail?: string) => {
      // A direct link from chat takes precedence without replacing the list's location.
      if (!id || rink || origin.current) saved.target = parseTarget(detail)
      onSelect?.(detail)
      const url = new URL(location.href)
      if (url.searchParams.get('panel') !== (rink ? 'rink' : 'library')) return
      const value = (rink ? rink + '/library' + (detail ? '/' : '') : '') + (detail ?? '')
      if (url.searchParams.get('detail') !== value) {
        url.searchParams.set('detail', value)
        history.replaceState(null, '', url)
      }
    },
    [onSelect, rink, id, saved],
  )
  useLayoutEffect(() => {
    if (!target) select()
  }, [target, select])

  // A page opened from a conversation closes back to it. One opened here returns to the list.
  const fromList =
    !id || !!origin.current || !!rink || new URLSearchParams(location.search).has('panel')
  const back = () => (fromList ? setTarget(null) : app.close())

  // Keep the browser mounted so Back returns to the same search, scroll position and file.
  const browsing = !target
  const returning = useRef(target)
  useLayoutEffect(() => {
    const root = library.current
    if (!root) return
    const previous = returning.current
    returning.current = target
    if (browsing && previous) {
      // After reopening there is no live trigger, so find the same version in the list.
      const file = CSS.escape(previous.file)
      const version = previous.version ? `[data-version="${previous.version}"]` : ''
      const button = origin.current?.isConnected
        ? origin.current
        : root.querySelector<HTMLButtonElement>(`.rk-lib-open[data-file="${file}"]${version}`)
      origin.current = null
      const focus = button ?? root.querySelector<HTMLInputElement>('input[type="search"]')
      focus?.focus({ preventScroll: true })
    } else if (!previous && origin.current) {
      root.querySelector<HTMLButtonElement>('.rk-reader-actions button:last-child')?.focus()
    }
  }, [browsing, target])

  return (
    <div ref={library} className="rk-lib" data-full-page={!rink || undefined} {...dropProps}>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files) add(event.target.files)
          event.target.value = ''
        }}
      />
      {target &&
        (opened ? (
          <FileView
            key={opened.file}
            positions={saved.positions}
            entry={opened}
            removed={!current}
            onDirty={setDirty}
            onAttach={attach}
            version={target.version}
            preview={target.preview}
            onSelect={select}
            menu={(row) => menu(opened, false, row)}
            onBack={back}
            onVersion={(version) => setTarget({ file: opened.file, version })}
          />
        ) : (
          <div className="rk-lib-view">
            <div className="rk-lib-notice">
              <p className="rk-lib-notice-title">This file isn’t in your Library</p>
              <p className="rk-lib-note">
                It may have been deleted, moved out of reach or not synced yet.
              </p>
              <Button size="small" variant="quiet" onClick={() => setTarget(null)}>
                Show all files
              </Button>
            </div>
          </div>
        ))}
      <Browser
        saved={saved}
        hidden={!browsing}
        all={all}
        folders={folders}
        folder={folder}
        query={query}
        pending={pending}
        onQuery={setQuery}
        onFolder={setFolder}
        filters={filters}
        onFilters={setFilters}
        onOpen={(button, entry, version) => {
          origin.current = button
          setTarget({ file: entry.file, version, preview: true })
        }}
        onUpload={() => picker.current?.click()}
        onRetry={send}
        onDismiss={(key) => setPending((list) => list.filter((p) => p.key !== key))}
        menu={(entry, row) => menu(entry, true, row)}
      />
      {drag && (
        <div className="rk-lib-drop" aria-hidden="true">
          {`Drop to add to ${(!target && folder) || (rink && destinationFor(rink)?.title) || 'Library'}`}
        </div>
      )}
      {dialog}
      {deleting && (
        <DeleteDialog
          {...deleting}
          latest={all.get(deleting.entry.file)}
          editing={dirty?.file === deleting.entry.file}
          onClose={(removed) => {
            setDeleting(undefined)
            if (removed && dirty?.file !== deleting.entry.file) setTarget(null)
            requestAnimationFrame(recoverFocus)
          }}
        />
      )}
      {plan && (
        <UploadDialog
          plan={plan}
          onClose={() => setPlan(null)}
          onUpload={() => {
            setPlan(null)
            start(plan)
          }}
        />
      )}
      <EditDialog
        editing={editing}
        folders={folders.map(([name]) => name)}
        onClose={() => setEditing(null)}
        onSave={async (entry, changes) => {
          if (await change(entry, changes)) setEditing(null)
        }}
      />
    </div>
  )
}

function Browser({
  saved,
  hidden,
  all,
  folders,
  folder,
  query,
  pending,
  onQuery,
  filters,
  onFilters,
  onFolder,
  onOpen,
  onUpload,
  onRetry,
  onDismiss,
  menu,
}: {
  saved: LibraryLocation
  hidden: boolean
  all: Map<string, Entry>
  folders: [string, Entry[]][]
  folder: string | null
  query: string
  pending: Pending[]
  onQuery(value: string): void
  onFolder(value: string | null): void
  filters: typeof emptyFilters
  onFilters(next: typeof emptyFilters): void
  onOpen(button: HTMLButtonElement, entry: Entry, version?: number): void
  onUpload(): void
  onRetry(item: Pending): void
  onDismiss(key: string): void
  menu(entry: Entry, row: Entry['latest']): ActionMenuItem[]
}) {
  const app = useApp()
  const [gallery, setGallery] = useState(saved.gallery ?? false)
  const [category, setCategory] = useState(saved.category ?? 'All')
  const list = [...all.values()].filter(
    (entry) => category === 'All' || libraryType(entry.latest) === category,
  )
  const filtered = Object.values(filters).some(Boolean)
  const [expanded, expand] = useState(saved.expanded ?? filtered)
  const { searching, results, busy, error, retry } = useSearch(query, list, filters)
  const inFolder = folder ? list.filter((e) => e.folder === folder).sort(newestFirst) : []
  const pinned = list.filter((e) => e.pinned).sort(newestFirst)
  const loose = list.filter((e) => (category !== 'All' || !e.folder) && !e.pinned).sort(newestFirst)
  const showRink = app.state.rinks.length > 1

  const chats = new Map(app.state.chats.map((c) => [c.id, c]))
  const byTitle = Map.groupBy(list, (e) => displayName(e.latest))

  const row = (entry: Entry, showFolder: boolean, version = entry.latest, content = false) => {
    const chat = chats.get(entry.chat)
    const title = displayName(entry.latest)
    const alike = byTitle.get(title)!
    // Files that differ only by type, such as a report and its PDF, show their full names.
    const peers = alike.filter((e) => e.name === entry.name)
    const duplicate = peers.length > 1
    const repeated =
      duplicate && peers.some((e) => e !== entry && chats.get(e.chat)?.title === chat?.title)
    return (
      <Row
        key={entry.file + ':' + version.version}
        title={peers.length < alike.length ? entry.name : title}
        version={version}
        result={searching}
        duplicate={duplicate}
        gallery={gallery}
        detail={[
          searching && entry.versions.length > 1 && `Version ${version.version}`,
          content && 'Contents',
          (searching || duplicate) && chat?.title,
          showFolder && entry.folder,
          showRink &&
            (searching || duplicate) &&
            chat?.kind !== 'main' &&
            rinkNameById(entry.rink, app.state.rinks),
          repeated ? new Date(version.created).toLocaleString() : when(version.created),
        ]
          .filter(Boolean)
          .join(' · ')}
        pinned={entry.pinned && (searching || folder !== null)}
        menu={menu(entry, version)}
        onOpen={(button) => onOpen(button, entry, searching ? version.version : undefined)}
      />
    )
  }

  const [limits, setLimits] = useState<Record<string, number>>(saved.limits ?? {})
  const listRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    Object.assign(saved, { gallery, category, expanded, limits })
  }, [saved, gallery, category, expanded, limits])
  useLayoutEffect(() => {
    if (!hidden && !busy) listRef.current!.scrollTop = saved.top ?? 0
  }, [hidden, busy, saved])
  const sections: { title: string; body: ReactNode; folders?: boolean; more?: boolean }[] = []
  // Grok Bot's Library shows five at a time. Search and folders stay complete.
  function group(title: string, files: Entry[]) {
    const count = limits[title] ?? 5
    if (files.length)
      sections.push({
        title,
        body: files.slice(0, count).map((e) => row(e, true)),
        more: files.length > count,
      })
  }
  if (searching) {
    if (results.length)
      sections.push({
        title: 'Results',
        body: results.map((e) => row(e.entry, true, e.row, e.content)),
      })
  } else if (folder) {
    sections.push({ title: folder, body: inFolder.map((e) => row(e, false)) })
  } else {
    group('Pinned', pinned)
    if (folders.length && category === 'All')
      sections.push({
        title: 'Folders',
        folders: true,
        body: folders.map(([name, items]) => (
          <li key={'folder:' + name} className="rk-lib-row">
            <button type="button" className="rk-lib-open" onClick={() => onFolder(name)}>
              <Folder size={16} aria-hidden className="rk-lib-icon" />
              <span className="rk-lib-name">{name}</span>
              <span className="rk-lib-detail">
                {items.length} {items.length === 1 ? 'file' : 'files'}
              </span>
            </button>
          </li>
        )),
      })
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number }
      weekInfo?: { firstDay: number }
    }
    const firstDay = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1
    const week = new Date(today)
    week.setDate(today.getDate() - ((today.getDay() - firstDay + 7) % 7))
    const groups = Map.groupBy(loose, (entry) => {
      const date = new Date(entry.latest.created)
      return date >= today ? 'Today' : date >= week ? 'This week' : 'Older'
    })
    for (const [title, files] of groups) group(title, files)
  }

  return (
    <div className="rk-lib-view rk-lib-browser" hidden={hidden}>
      <header className="rk-lib-head">
        <div className="rk-lib-titlebar">
          {folder && !searching && (
            <IconButton
              label="All files"
              variant="quiet"
              size="small"
              onClick={() => onFolder(null)}
            >
              <ArrowLeft size={16} aria-hidden />
            </IconButton>
          )}
          <SearchField
            label="Search files"
            placeholder="Search files and contents"
            value={query}
            onChange={onQuery}
          />
          <IconButton
            label="Upload files"
            title="Upload files"
            variant="quiet"
            size="small"
            onClick={onUpload}
          >
            <Upload size={16} aria-hidden />
          </IconButton>
        </div>
        <div className="rk-lib-layout">
          <div className="rk-lib-pills" role="group" aria-label="Show" data-glide>
            {['All', 'Pages', 'Media', 'Files'].map((name) => (
              <Button
                key={name}
                variant="quiet"
                size="small"
                aria-pressed={name === category}
                onClick={() => {
                  onFolder(null)
                  setCategory(name)
                }}
              >
                {name}
              </Button>
            ))}
          </div>
          <IconButton
            label={gallery ? 'Show as list' : 'Show as gallery'}
            title={gallery ? 'Show as list' : 'Show as gallery'}
            variant="quiet"
            size="small"
            onClick={() => setGallery(!gallery)}
          >
            {gallery ? <List size={16} aria-hidden /> : <LayoutGrid size={16} aria-hidden />}
          </IconButton>
          <IconButton
            label="Filter files"
            title="Filter files"
            aria-expanded={expanded}
            variant="quiet"
            size="small"
            onClick={() => expand(!expanded)}
          >
            <SlidersHorizontal size={16} aria-hidden />
          </IconButton>
        </div>
        <div className="rk-lib-filter-drawer" inert={!expanded}>
          <div>
            <SearchFilters value={filters} change={onFilters} list={list} />
          </div>
        </div>
        {!expanded && filtered && (
          <Button variant="quiet" size="small" onClick={() => onFilters(emptyFilters)}>
            Clear filters
          </Button>
        )}
      </header>
      <div
        className="rk-lib-doc"
        ref={listRef}
        onScroll={({ currentTarget }) => {
          if (!hidden) saved.top = currentTarget.scrollTop
          // A top-layer menu otherwise stays pinned to the window over unrelated files.
          const menu = currentTarget.querySelector<HTMLElement>('.rk-lib-actions :popover-open')
          const trigger = menu?.parentElement?.querySelector('[aria-haspopup="menu"]')
          if (!menu || !trigger) return
          const bounds = currentTarget.getBoundingClientRect()
          const anchor = trigger.getBoundingClientRect()
          if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) menu.hidePopover()
        }}
      >
        {pending.length > 0 && (
          <ul className="rk-lib-list" aria-label="Uploads">
            {pending.map((item) => (
              <li key={item.key} className="rk-lib-row" data-error={!!item.error || undefined}>
                <span className="rk-lib-open" role="status">
                  {item.error ? (
                    <FileIcon size={16} aria-hidden className="rk-lib-icon" />
                  ) : (
                    <LoaderCircle size={16} aria-hidden className="rk-lib-icon rk-lib-spin" />
                  )}
                  <span className="rk-lib-name">{item.file.name}</span>
                  <span className="rk-lib-detail">{item.error ?? 'Uploading…'}</span>
                </span>
                {item.error && (
                  <>
                    <IconButton
                      label={`Retry ${item.file.name}`}
                      variant="quiet"
                      size="small"
                      onClick={() => onRetry(item)}
                    >
                      <RotateCw size={15} aria-hidden />
                    </IconButton>
                    <IconButton
                      label={`Dismiss ${item.file.name}`}
                      variant="quiet"
                      size="small"
                      onClick={() => onDismiss(item.key)}
                    >
                      <X size={15} aria-hidden />
                    </IconButton>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {busy && (
          <p role="status" className="rk-lib-note">
            Searching contents…
          </p>
        )}
        {error && (
          <div role="alert" className="rk-lib-note">
            Content search incomplete. {error}{' '}
            <Button variant="quiet" size="small" onClick={retry}>
              Retry
            </Button>
          </div>
        )}
        {sections.map((section) => (
          <section key={section.title} className="rk-lib-section" aria-label={section.title}>
            <h3 className="rk-lib-heading">{section.title}</h3>
            <ul className="rk-lib-list" data-gallery={(gallery && !section.folders) || undefined}>
              {section.body}
            </ul>
            {section.more && (
              <Button
                size="small"
                variant="quiet"
                aria-label={'Show more in ' + section.title}
                onClick={() =>
                  setLimits((old) => ({ ...old, [section.title]: (old[section.title] ?? 5) + 5 }))
                }
              >
                Show more
              </Button>
            )}
          </section>
        ))}
        {!busy && !error && !sections.length && !pending.length && (
          <div className="rk-lib-notice">
            {searching || category !== 'All' ? (
              <p className="rk-lib-notice-title">
                {query.trim() ? `No files match “${query.trim()}”` : 'No files match these filters'}
              </p>
            ) : (
              <>
                <p className="rk-lib-notice-title">No files yet</p>
                <p className="rk-lib-note">Drop files here or open files saved by your Rinks.</p>
                <Button size="small" variant="quiet" onClick={onUpload}>
                  <Upload size={14} aria-hidden />
                  Upload files
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function Row({
  title,
  gallery,
  duplicate,
  result,
  version,
  detail,
  pinned,
  menu,
  onOpen,
}: {
  title: string
  gallery: boolean
  duplicate: boolean
  result: boolean
  version: Entry['latest']
  detail: string
  pinned: boolean
  menu: ActionMenuItem[]
  onOpen(button: HTMLButtonElement): void
}) {
  const stacked = result || gallery || duplicate
  const kind = kindOf(version)
  const [broken, setBroken] = useState(false)
  return (
    <li className="rk-lib-row">
      <button
        type="button"
        className="rk-lib-open"
        title={version.name}
        data-file={version.file}
        data-version={version.version}
        onClick={(event) => onOpen(event.currentTarget)}
      >
        {kind === 'image' && !broken ? (
          <img
            className="rk-lib-thumb"
            src={filePath(version)}
            alt=""
            loading="lazy"
            onError={() => setBroken(true)}
          />
        ) : (
          <KindIcon kind={kind} size={gallery ? 36 : 16} />
        )}
        {stacked ? (
          <span className="rk-lib-result">
            <span className="rk-lib-name">{title}</span>
            <span className="rk-lib-meta">{detail}</span>
          </span>
        ) : (
          <span className="rk-lib-name">{title}</span>
        )}
        {pinned && <Pin size={13} aria-label="Pinned" className="rk-lib-icon" />}
        {!stacked && <span className="rk-lib-detail">{detail}</span>}
      </button>
      <span className="rk-lib-actions">
        <ActionMenu
          label={
            duplicate
              ? `More for ${title}, ${detail}`
              : result
                ? `More for ${title}, version ${version.version}`
                : `More for ${title}`
          }
          trigger={<More />}
          items={menu}
          size="small"
        />
      </span>
    </li>
  )
}

function DeleteDialog({
  entry,
  version,
  latest,
  editing,
  onClose,
}: {
  entry: Entry
  version: number
  latest?: Entry
  editing: boolean
  onClose(removed: boolean): void
}) {
  const app = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cleanup, setCleanup] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const changed =
    latest && (latest.name !== entry.name || latest.latest.version !== entry.latest.version)
  const gone = !latest && !busy
  useEffect(() => {
    if (!busy && (error || changed || gone)) cancel.current?.focus()
  }, [busy, changed, error, gone])
  const chat = app.state.chats.find((c) => c.id === entry.chat)
  const count = entry.versions.length
  const duplicate = app.state.files.some(
    (f) => f.file !== entry.file && f.name === entry.name && f.chat === entry.chat,
  )
  async function remove() {
    setBusy(true)
    if (!cleanup) setError('')
    try {
      await api('files/' + encodeURIComponent(entry.file), 'DELETE', {
        version: entry.latest.version,
        name: entry.name,
      })
      await app.refresh()
      onClose(true)
    } catch (cause) {
      if (cause instanceof RequestError) setCleanup(cause.status === 503)
      setError(
        cause instanceof TypeError
          ? 'Deletion not confirmed. Check your connection and try again.'
          : describe(cause),
      )
      setBusy(false)
      void app.refresh()
    }
  }
  return (
    <Dialog
      open
      title={cleanup ? 'Storage cleanup incomplete' : gone ? 'File unavailable' : 'Delete file?'}
      onClose={() => !busy && onClose(gone || cleanup)}
    >
      {changed ? (
        <p className="rk-lib-copy" role="alert">
          The file changed. Close this dialog and review <strong>{latest.name}</strong>, version{' '}
          {latest.latest.version}, before deleting.
        </p>
      ) : gone || cleanup ? (
        <p className="rk-lib-copy" role="alert">
          {cleanup ? (
            error
          ) : (
            <>
              <strong>{entry.name}</strong> is no longer in your Library.
            </>
          )}
        </p>
      ) : (
        <>
          <p className="rk-lib-copy">
            Delete {count > 1 ? `all ${count} versions of ` : ''}
            <strong>{entry.name}</strong>
            {chat && (
              <>
                {' '}
                from <strong>{chat.title}</strong>
              </>
            )}
            ? Links to this file will stop working.
          </p>
          {duplicate && (
            <p className="rk-lib-copy">
              {entry.folder && <>{entry.folder} · </>}Last saved{' '}
              {new Date(entry.latest.created).toLocaleString()}
            </p>
          )}
          {version !== entry.latest.version && (
            <p className="rk-lib-copy">
              You selected version {version}. The latest is version {entry.latest.version}.
            </p>
          )}
          {editing && (
            <p className="rk-lib-copy">
              Your unsaved edits will stay open here so you can download them.
            </p>
          )}
          <p className="rk-lib-copy">
            Copies, downloads and earlier backups stay intact. Chats, Activity and saved memories
            may still contain the contents.
          </p>
          {error && (
            <p className="rk-lib-copy" role="alert">
              {error}
            </p>
          )}
        </>
      )}
      <footer>
        <Button
          ref={cancel}
          variant="quiet"
          disabled={busy}
          onClick={() => onClose(gone || cleanup)}
        >
          {gone || cleanup ? 'Close' : 'Cancel'}
        </Button>
        {(!gone || cleanup) && (
          <Button
            variant="solid"
            disabled={changed}
            aria-disabled={busy}
            onClick={busy ? undefined : remove}
          >
            {cleanup ? (busy ? 'Retrying…' : 'Retry cleanup') : busy ? 'Deleting…' : 'Delete file'}
          </Button>
        )}
      </footer>
    </Dialog>
  )
}

function EditDialog({
  editing,
  folders,
  onClose,
  onSave,
}: {
  editing: Editing
  folders: string[]
  onClose(): void
  onSave(entry: Entry, changes: { name?: string; folder?: string }): Promise<void>
}) {
  // The typed value belongs to one edit, so opening another edit starts from its own value.
  const [typed, setTyped] = useState<{ for: Editing; value: string }>({ for: null, value: '' })
  const [busy, setBusy] = useState(false)
  const value =
    typed.for === editing
      ? typed.value
      : editing?.kind === 'rename'
        ? editing.entry.name
        : (editing?.entry.folder ?? '')
  const setValue = (next: string) => setTyped({ for: editing, value: next })
  const rename = editing?.kind === 'rename'
  const valid = rename ? value.trim().length > 0 : true
  const submit = async () => {
    if (!editing || !valid || busy) return
    setBusy(true)
    await onSave(editing.entry, rename ? { name: value.trim() } : { folder: value.trim() })
    setBusy(false)
  }
  return (
    <Dialog
      open={editing !== null}
      title={rename ? 'Rename file' : 'Move to folder'}
      onClose={onClose}
    >
      <TextField
        label={rename ? 'Name' : 'Folder'}
        value={value}
        placeholder={rename ? undefined : 'No folder'}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && submit()}
      />
      {!rename && (
        <>
          {folders.length > 0 && (
            <ActionMenu
              label="Existing folders"
              trigger="Choose existing folder"
              size="small"
              items={folders.map((name) => ({
                label: name,
                selected: value === name,
                onSelect: () => setValue(name),
              }))}
            />
          )}
          <p className="rk-lib-note rk-lib-hint">
            Type a new name to create a folder. Leave it empty to remove the file from its folder.
          </p>
        </>
      )}
      <footer>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="solid" disabled={!valid || busy} onClick={submit}>
          {rename ? 'Rename' : 'Move'}
        </Button>
      </footer>
    </Dialog>
  )
}

function UploadDialog({
  plan,
  onClose,
  onUpload,
}: {
  plan: Plan
  onClose(): void
  onUpload(): void
}) {
  const app = useApp()
  const { chat, files } = plan
  const kind = conversationKind(chat)
  const names = new Intl.ListFormat(undefined, { type: 'conjunction' }).format(
    chat.members.map((id) => rinkNameById(id, app.state.rinks) ?? id),
  )
  return (
    <Dialog open title={`Upload to ${chat.title}?`} onClose={onClose}>
      <p className="rk-lib-copy">
        <strong>{chat.title}</strong> · {kind}
      </p>
      <p className="rk-lib-copy">
        <strong>{names}</strong> will have access to{' '}
        {files.length === 1 ? <strong>{files[0].name}</strong> : `these ${files.length} files`}
        {kind === 'main' || kind === 'chat' ? ' across ordinary chats.' : ' in this conversation.'}
      </p>
      <footer>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="solid" onClick={onUpload}>
          Upload
        </Button>
      </footer>
    </Dialog>
  )
}
