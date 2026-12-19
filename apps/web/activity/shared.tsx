import { computerName } from '../computers/name.ts'
import { rinkName } from '../profile/types.ts'
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { Button, IconButton } from '@ghoul/ui'
import {
  ArrowUpRight,
  Bot,
  BotMessageSquare,
  Clock3,
  FileText,
  MessageSquare,
  MessagesSquare,
  ScanSearch,
  type LucideIcon,
} from 'lucide-react'
import type { InstanceState, Ref, Run } from '../../../packages/contracts/index.ts'
import { describe, post, RequestError, useApp } from '../client.ts'
import { Disclosure } from '../ghoul/index.ts'

// Assign colors once per snapshot in creation order, including completed work.
// A job keeps its color when other jobs leave Activity or move into history.
const helperIndexes = new WeakMap<Run[], Map<string, number>>()
function helperIndex(runs: Run[], id: string) {
  let indexes = helperIndexes.get(runs)
  if (!indexes) {
    indexes = new Map()
    const counts = new Map<string, number>()
    for (const run of runs) {
      if (run.kind !== 'helper') continue
      const index = counts.get(run.rink) ?? 0
      indexes.set(run.id, index)
      counts.set(run.rink, index + 1)
    }
    helperIndexes.set(runs, indexes)
  }
  return indexes.get(id) ?? 0
}

export function HelperIcon({ run, size, icon }: { run: Run; size: number; icon?: LucideIcon }) {
  const { state } = useApp()
  const index = helperIndex(state.runs, run.id)
  const Icon = icon ?? (index % 2 ? BotMessageSquare : Bot)
  return <Icon className="rk-helper-icon" data-helper={index % 4} size={size} aria-hidden />
}

// The panel remounts after each navigation. Put keyboard focus back on the matching control.
let refocus: string | undefined
export function focusNext(selector: string) {
  refocus = selector
  requestAnimationFrame(() => requestAnimationFrame(() => (refocus = undefined)))
}
export const runSelector = (id: string) => '[data-run="' + CSS.escape(id) + '"]'
export function useRefocus() {
  useLayoutEffect(() => {
    const target = refocus && document.querySelector<HTMLElement>(refocus)
    if (!target) return
    refocus = undefined
    target.focus()
  }, [])
}

const relative = new Intl.RelativeTimeFormat(undefined, { style: 'narrow' })
const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const year = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

/** `2h ago` within a day, then `Dec 14`. The year appears once it differs. */
function compact(date: Date, now = new Date()) {
  const minutes = Math.round((date.getTime() - now.getTime()) / 60_000)
  if (!minutes) return 'just now'
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute')
  if (Math.abs(minutes) < 1440) return relative.format(Math.trunc(minutes / 60), 'hour')
  return (date.getFullYear() === now.getFullYear() ? day : year).format(date)
}
/** A step's own time, for a log where several happen close together. */
function clock(date: Date) {
  const today = date.toDateString() === new Date().toDateString()
  return (today ? '' : day.format(date) + ', ') + time.format(date)
}

export const kindLabels: Record<Run['kind'], string> = {
  chat: 'Conversation',
  helper: 'Helper',
  check: 'Review',
  peer: 'Peer',
  routine: 'Routine',
}

export const workIcons: Record<Run['kind'], LucideIcon> = {
  chat: MessageSquare,
  helper: Bot,
  routine: Clock3,
  check: ScanSearch,
  peer: MessagesSquare,
}

export function chatLabel(chatId: string, rinkId: string | undefined, state: InstanceState) {
  const chat = state.chats.find((c) => c.id === chatId)
  if (!chat) return ''
  const rink = rinkId ? state.rinks.find((r) => r.id === rinkId) : undefined
  if (
    chat.kind === 'main' &&
    (!rink || chat.title === rink.name || chat.title === rinkName(rink, state.rinks))
  )
    return 'Main conversation'
  return chat.title
}

/** What a run is to the work it belongs to. */
export const roleLabel = (run: Run) =>
  run.kind === 'chat' && run.parent ? 'Follow-up' : kindLabels[run.kind]

export function runTitle(run: Run, state: InstanceState) {
  if (run.kind !== 'chat' && run.title) return run.title
  return (run.origin && state.messages.find((m) => m.id === run.origin)?.body) || run.title
}

export function runContext(run: Run, state: InstanceState) {
  const rink = state.rinks.find((a) => a.id === run.rink)
  const chatName = chatLabel(run.chat, run.rink, state)
  const detail =
    run.kind === 'chat'
      ? run.parent
        ? ['Follow-up', chatName].filter(Boolean).join(' · ')
        : chatName || kindLabels.chat
      : [kindLabels[run.kind], chatName].filter(Boolean).join(' · ')
  const summary = [rink && rinkName(rink, state.rinks), detail].filter(Boolean).join(' · ')
  return { rink, chatName, detail, summary }
}

export { describeAction } from './actions.ts'

export function describeState(value: string) {
  switch (value) {
    case 'done':
      return 'Completed'
    case 'error':
      return 'Failed'
    case 'declined':
      return 'Declined'
    case 'not_sent':
      return 'Not sent'
    case 'unknown':
      return 'Outcome unconfirmed'
    case 'superseded':
      return 'Superseded'
    case 'waiting':
      return 'Waiting for response'
    case 'started':
      return 'In progress'
    case 'sending':
      return 'In progress (unconfirmed)'
    case 'approved':
      return 'Approved, awaiting execution'
    case 'delivered':
      return 'Decision relayed to Rink'
    default:
      return value
  }
}

const uuid = /(?<![\w/=#-])[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(?![\w-])/gi

/** Shows Rinkie's own record IDs by name. Links and other services' IDs stay as they are. */
export function useNames() {
  const { state } = useApp()
  const names = useMemo(
    () =>
      new Map<string, string>([
        ...state.runs.map((r) => [r.id, r.title] as const),
        ...state.memories.map((m) => [m.id, m.body] as const),
        ...state.routines.map((r) => [r.id, r.title] as const),
        ...state.decisions.map((d) => [d.id, d.question] as const),
        ...state.messages.map((m) => [m.id, m.body || 'Message'] as const),
        ...state.chats.map((c) => [c.id, c.title] as const),
        ...state.files.map((f) => [f.file, f.name] as const),
        ...state.rinks.map((r) => [r.id, rinkName(r, state.rinks)] as const),
        ...state.computers.map((c) => [c.id, computerName(c, state)] as const),
        ...[...state.connections, ...state.machines].map((r) => [r.id, r.name] as const),
      ]),
    [state],
  )
  const text = (value: string) => value.replace(uuid, (id) => names.get(id.toLowerCase()) || id)
  const json = (value: unknown) =>
    JSON.stringify(value, (_, v: unknown) => (typeof v === 'string' ? text(v) : v), 2)
  return { text, json }
}

/** A compact time. The full date is its tooltip. `log` shows the time of day. */
export function Stamp({ value, log }: { value: string; log?: boolean }) {
  const date = new Date(value)
  return (
    <time dateTime={value} title={date.toLocaleString()}>
      {log ? clock(date) : compact(date)}
    </time>
  )
}

export function Fold({
  name,
  children,
  initial = false,
  onToggle,
}: {
  name: ReactNode
  children: ReactNode
  initial?: boolean
  onToggle?: (open: boolean) => void
}) {
  const [visited, setVisited] = useState(initial)
  return (
    <Disclosure
      className="act-fold"
      summary={name}
      defaultOpen={initial}
      onOpenChange={(open) => {
        if (open) setVisited(true)
        onToggle?.(open)
      }}
    >
      {visited && children}
    </Disclosure>
  )
}

export function Source({
  run,
  chat,
  result,
  before,
  text,
}: {
  run?: Run
  chat: string
  result?: boolean
  before?: string
  text?: string
}) {
  const { state, goChat } = useApp()
  const source = run?.origin ?? state.runs.find((r) => r.id === run?.root)?.origin
  const message =
    (result &&
      run &&
      state.messages.findLast(
        (m) => m.run === run.id && m.role === 'assistant' && (!before || m.created <= before),
      )) ||
    state.messages.find((m) => m.id === source)
  const chatName = chatLabel(message?.chat ?? chat, run?.rink, state)
  const title =
    result || !source
      ? chatName
        ? `Open in ${chatName}`
        : 'Open in conversation'
      : chatName
        ? `Go to original request in ${chatName}`
        : 'Go to original request'
  if (text)
    return (
      <button
        type="button"
        className="act-link"
        onClick={() => goChat(message?.chat ?? chat, message?.id)}
      >
        <MessageSquare size={14} aria-hidden />
        <span>{text}</span>
        <ArrowUpRight size={13} aria-hidden />
      </button>
    )
  return (
    <IconButton
      size="small"
      variant="quiet"
      label={title}
      title={title}
      onClick={() => goChat(message?.chat ?? chat, message?.id)}
    >
      <MessageSquare size={15} />
    </IconButton>
  )
}

export function FileVersion({
  value,
  name,
  latest,
  context,
  currentRun,
  compact,
}: {
  value: Ref
  name?: string
  latest?: number | null
  context?: 'checked' | 'saved' | 'action'
  currentRun?: string
  compact?: boolean
}) {
  const { state, open } = useApp()
  const versions = state.files
    .filter((f) => f.file === value.file)
    .sort((a, b) => a.version - b.version)
  const file = versions.find((f) => f.version === value.version)
  const newest = versions.reduce((n, f) => Math.max(n, f.version), latest ?? value.version)
  const latestFile = versions.find((f) => f.version === newest)
  const newerCount = versions.filter((f) => f.version > value.version).length
  const show = (version: number) => open('library', value.file + ':' + version)

  const roleNote =
    context === 'checked'
      ? 'Checked version'
      : context === 'saved'
        ? 'Saved by this work'
        : context === 'action'
          ? 'Exact version for this action'
          : ''

  let newerSource = ''
  let newerRunId: string | undefined
  if (newest > value.version && latestFile) {
    if (latestFile.run) {
      const laterRun = state.runs.find((r) => r.id === latestFile.run)
      const laterRink = state.rinks.find((r) => r.id === (laterRun?.rink ?? latestFile.rink))
      const laterChat = chatLabel(laterRun?.chat ?? latestFile.chat, laterRink?.id, state)
      if (laterRun && laterRun.id === currentRun) {
        newerSource = 'Saved later in this work'
      } else {
        const who = laterRink ? `Saved by ${laterRink.name}` : 'Saved in another run'
        newerSource = laterChat ? `${who} in ${laterChat}` : who
        if (laterRun) newerRunId = laterRun.id
      }
    } else {
      newerSource = 'Saved in Library outside a run'
    }
  }

  const relationNote =
    newest > value.version
      ? context === 'checked'
        ? 'not included in this check'
        : context === 'action'
          ? `this action still uses v${value.version}`
          : ''
      : ''

  if (compact)
    return (
      <div className="act-file act-file-compact">
        <button type="button" className="act-link" onClick={() => show(value.version)}>
          <FileText size={14} aria-hidden />
          <span>
            {file?.name ?? 'File'} · v{value.version}
          </span>
        </button>
        {newest > value.version && (
          <button type="button" className="act-link" onClick={() => show(newest)}>
            v{newest} newer
            <ArrowUpRight size={13} aria-hidden />
          </button>
        )}
      </div>
    )

  return (
    <div className="act-file" data-has-newer={newest > value.version || undefined}>
      <div className="act-file-head">
        <button type="button" className="act-link" onClick={() => show(value.version)}>
          <FileText size={15} aria-hidden />
          <span>
            {name ?? file?.name ?? 'File'} · v{value.version}
          </span>
        </button>
        {(roleNote || file?.created) && (
          <span className="act-file-meta">
            {roleNote}
            {roleNote && file?.created && ' · '}
            {file?.created && <Stamp value={file.created} />}
          </span>
        )}
      </div>
      {newest > value.version && (
        <div className="act-file-newer">
          <div className="act-file-note">
            <strong>
              {newerCount > 1
                ? `Latest is v${newest} (${newerCount} newer)`
                : `Newer version: v${newest}`}
            </strong>
            {(newerSource || relationNote || latestFile?.created) && (
              <span>
                {[newerSource, relationNote].filter(Boolean).join(' — ')}
                {(newerSource || relationNote) && latestFile?.created && ' · '}
                {latestFile?.created && <Stamp value={latestFile.created} />}
              </span>
            )}
          </div>
          <div className="act-file-actions">
            <button type="button" className="act-link" onClick={() => show(newest)}>
              Open v{newest}
              <ArrowUpRight size={13} aria-hidden />
            </button>
            {newerRunId && (
              <button
                type="button"
                className="act-link"
                onClick={() => open('activity', newerRunId)}
              >
                Inspect run
                <ArrowUpRight size={13} aria-hidden />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function useSubmit() {
  const { refresh, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function send(path: string, body: unknown) {
    if (busy) return false
    setBusy(true)
    setError('')
    try {
      await post(path, body)
      await refresh()
      return true
    } catch (e) {
      if (e instanceof RequestError && e.status === 409) {
        toast(describe(e))
        await refresh()
      } else if (e instanceof TypeError && !navigator.onLine) {
        setError('You’re offline. Reconnect and refresh to check the result.')
      } else setError(describe(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, send, error: error && <p role="alert">{error}</p> }
}

// One question can be open in chat, Activity and Needs you. Share a single
// draft in this window only. Unsent answers never enter browser storage.
type Draft = { text: string; sending?: boolean }
type Answers = Record<string, Draft>
const AnswerContext = createContext<{
  drafts: Answers
  change: (key: string, value: Draft) => void
} | null>(null)

export function AnswerDrafts({
  children,
  decisions,
}: {
  children: ReactNode
  decisions: InstanceState['decisions']
}) {
  const [drafts, set] = useState<Answers>({})
  useEffect(() => {
    set((prev) => {
      const keys = Object.keys(prev)
      if (!keys.length) return prev
      const live = keys.filter((id) => decisions.some((d) => d.id === id && !d.resolved))
      return live.length === keys.length
        ? prev
        : Object.fromEntries(live.map((id) => [id, prev[id]]))
    })
  }, [decisions])
  const change = (key: string, value: Draft) => set((prev) => ({ ...prev, [key]: value }))
  return <AnswerContext.Provider value={{ drafts, change }}>{children}</AnswerContext.Provider>
}

export function Reply({
  label,
  placeholder,
  busy,
  send,
  question,
}: {
  label: string
  placeholder: string
  busy: boolean
  send(text: string): Promise<void | boolean>
  question: string
}) {
  const shared = useContext(AnswerContext)
  const draft = shared?.drafts[question]
  const text = draft?.text ?? ''
  const set = (text: string) => shared?.change(question, { text })
  busy ||= !!draft?.sending
  return (
    <form
      className="act-reply"
      onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim() || busy) return
        shared?.change(question, { text, sending: true })
        void send(text).then((ok) => {
          if (!ok) shared?.change(question, { text })
        })
      }}
    >
      <textarea
        aria-label={placeholder}
        placeholder={placeholder}
        rows={2}
        value={text}
        readOnly={busy}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }}
      />
      <Button size="small" type="submit" disabled={busy || !text.trim()}>
        {busy ? 'Sending…' : label}
      </Button>
    </form>
  )
}
