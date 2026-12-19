import { computerName } from './computers/name.ts'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ActionMenu, Button, Dialog, IconButton, SearchList, TextField } from '@ghoul/ui'
import {
  Activity,
  ArrowUpRight,
  Bookmark,
  CalendarClock,
  BookOpen,
  Building2,
  Boxes,
  Brain,
  Columns2,
  Ellipsis,
  Clock3,
  Command,
  ChartNoAxesCombined,
  DatabaseBackup,
  PenLine,
  MessagesSquare,
  FileText,
  FolderOpen,
  Inbox,
  Library,
  Link2,
  MessageSquare,
  Monitor,
  Palette,
  PanelRight,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  SquarePen,
  UserRoundPlus,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import type { Chat, Message, Rink } from '../../packages/contracts/index.ts'
import { api, post, useApp, describe, submitMessage, type View } from './client.ts'
import { chatLink, isDeleted } from './Message.tsx'
import { summaryText } from './rich/index.tsx'
import { Mark } from './Mark.tsx'
import { liveLine, WorkIcon, WorkLine } from './Runs.tsx'
import { currentWork, relatedQuestions, workState } from './instance.ts'
import { CreateRink } from './Setup.tsx'
import type { ComposerPort } from './editor.ts'
import { TopicIcon, type Placement } from './Parallel.tsx'
import { profileDetail } from './profile/navigation.ts'
import { rinkName } from './profile/types.ts'
import { usePlace } from './workspaces/place.tsx'
import { WorkspaceSwitch } from './workspaces/index.tsx'
import { Select } from './Select.tsx'
import type { RefObject } from 'react'

export const views: Record<View, [string, LucideIcon]> = {
  search: ['Search', Search],
  needs: ['Needs you', Inbox],
  activity: ['Activity', Activity],
  rink: ['Rink', SlidersHorizontal],
  library: ['Library', Library],
  computers: ['Computers', Monitor],
  connections: ['Connections', Link2],
  settings: ['Settings', Settings2],
  diagnostics: ['Diagnostics', ChartNoAxesCombined],
  backups: ['Backups', DatabaseBackup],
  appearance: ['Appearance', Palette],
  devices: ['Devices', ShieldCheck],
  workspaces: ['Workspaces', Building2],
  models: ['Models', Boxes],
  mind: ['Mind', FileText],
  memory: ['Memory', Brain],
  routines: ['Routines', Clock3],
  context: ['Current context', BookOpen],
  setup: ['Setup', SlidersHorizontal],
  bookmarks: ['Saved messages', Bookmark],
  new: ['New conversation', SquarePen],
  create: ['New Rink', Plus],
  group: ['New group', UsersRound],
}
export const profileViews: View[] = ['mind', 'context', 'memory', 'routines', 'setup']
export const settingsViews: View[] = [
  'workspaces',
  'appearance',
  'models',
  'devices',
  'connections',
  'backups',
  'diagnostics',
]
/** Views a Workspace member can use. The rest manage the Instance itself. */
export const memberViews = new Set<View>(['workspaces', 'appearance', 'devices'])
export const startupScreens: View[] = [
  'needs',
  'activity',
  'library',
  'computers',
  'bookmarks',
  'settings',
  ...settingsViews,
]
export function ViewLink({
  view,
  extra,
  active,
  id,
}: {
  view: View
  extra?: ReactNode
  active?: boolean
  id?: string
}) {
  const [name, Icon] = views[view]
  const { open } = useApp()
  return (
    <button
      type="button"
      className="rk-row"
      title={name}
      data-active={active || undefined}
      aria-current={active ? 'page' : undefined}
      onClick={() => open(view, id)}
    >
      <Icon size={19} />
      <span>{name}</span>
      {extra}
    </button>
  )
}
/**
 * A short notice that floats over the page, so nothing under it moves. It leaves by
 * itself unless someone is pointing at it or has focus in it. `inline` keeps it as a
 * line inside a message.
 */
export function Toast({
  notice,
  inline,
  onClose,
}: {
  notice: { message: string }
  inline?: boolean
  onClose(): void
}) {
  const root = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const [held, hold] = useState(false)
  const [leaving, leave] = useState(false)
  useEffect(() => leave(false), [notice])
  useEffect(() => {
    if (inline || held) return
    const timer = setTimeout(() => leave(true), 6000)
    return () => clearTimeout(timer)
  }, [notice, inline, held])
  useEffect(() => {
    if (!leaving) return
    let current = true
    const exit = root.current!.getAnimations().map((a) => a.finished)
    void Promise.allSettled(exit).then(() => current && close.current())
    return () => {
      current = false
    }
  }, [leaving])
  return (
    <div
      ref={root}
      className="rk-toast"
      role="status"
      data-leaving={leaving || undefined}
      onPointerEnter={() => hold(true)}
      onPointerLeave={() => hold(false)}
      onFocus={() => hold(true)}
      onBlur={() => hold(false)}
    >
      <span>{notice.message}</span>
      <IconButton
        size="small"
        label="Dismiss"
        variant="quiet"
        onClick={() => (inline ? onClose() : leave(true))}
      >
        <X size={15} />
      </IconButton>
    </div>
  )
}
type NavProps = {
  current: string
  view?: View
  tab: (id: string) => void
  rename: (chat: Chat) => void
  side: (id: string, mode: 'side' | 'split') => void
  pick: (mode: Placement) => void
  returnToTabs?: () => void
}
export function Sidebar({ current, view, tab, rename, side, pick, returnToTabs }: NavProps) {
  const destination =
    view && startupScreens.includes(view)
      ? settingsViews.includes(view) && view !== 'connections'
        ? 'settings'
        : view
      : undefined
  const { state, goChat, open } = useApp()
  const place = usePlace()
  const pending = state.decisions.filter((d) => !d.resolved).length
  const live = currentWork(state.runs)
  const scroll = useRef<HTMLDivElement>(null)
  // A message arriving never moves a topic under the pointer.
  const groups: Chat[] = []
  const topics = new Map<string, Chat[]>()
  const mains = new Map<string, Chat>()
  for (const c of state.chats) {
    if (c.kind === 'main') mains.set(c.members[0], c)
    else if (c.kind === 'group' || c.members.length > 1) groups.push(c)
    else {
      const list = topics.get(c.members[0]) ?? []
      list.push(c)
      topics.set(c.members[0], list)
    }
  }
  useLayoutEffect(() => {
    scroll.current
      ?.querySelector<HTMLElement>('.rk-chat-row[aria-current]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [current, destination])
  function row(chat: Chat, owner?: Rink) {
    const highlighted = chat.id === current && !destination
    const label = owner ? rinkName(owner, state.rinks) : chat.title
    const ongoing = live.filter((t) => t.chat === chat.id)
    const jobs = ongoing.filter((t) => t.kind !== 'chat' || t.parent)
    const states = ongoing.map((t) => workState(t, state))
    const status = states.every((s) => s === states[0]) ? states[0] : 'active'
    const actions = owner
      ? [
          ...(
            [
              ['Activity', Activity],
              ['Library', Library],
              ['Skills', Command],
              ['Settings', Settings2],
            ] as const
          ).map(([label, Icon]) => ({
            label,
            icon: <Icon size={16} />,
            onSelect: () => open('rink', owner.id + '/' + label.toLowerCase()),
          })),
          {
            label: 'New conversation',
            icon: <SquarePen />,
            separator: true,
            onSelect: () => open('new', owner.id),
          },
        ]
      : [{ label: 'Rename', icon: <PenLine />, onSelect: () => rename(chat) }]
    const here = chat.id === current
    return (
      <div key={chat.id}>
        <div className="rk-focus" data-active={highlighted || undefined}>
          <button
            className="rk-chat-row"
            type="button"
            title={label}
            aria-label={label}
            aria-current={highlighted ? 'page' : undefined}
            onClick={(e) => (e.metaKey || e.ctrlKey ? tab(chat.id) : goChat(chat.id))}
          >
            <span className="rk-row-head">
              {owner ? <Mark rink={owner} size={23} decorative /> : <TopicIcon chat={chat} />}
              <span>{label}</span>
              {!!ongoing.length && !jobs.length && (
                <small>
                  {ongoing.length > 1 ? ongoing.length + ' ' : ''}
                  {status}
                </small>
              )}
            </span>
          </button>
          <ActionMenu
            label={label + ' options'}
            size="small"
            trigger={<Ellipsis size={16} />}
            items={[
              ...actions,
              {
                label: here ? 'New tab' : 'Open in new tab',
                icon: <Plus />,
                onSelect: () => (here ? pick('tab') : tab(chat.id)),
              },
              {
                label: 'Open to the side',
                icon: <PanelRight />,
                onSelect: () => (here ? pick('side') : side(chat.id, 'side')),
              },
              {
                label: 'Split view',
                icon: <Columns2 />,
                onSelect: () => (here ? pick('split') : side(chat.id, 'split')),
              },
              ...(here && returnToTabs
                ? [{ label: 'Return to tabs', icon: <MessagesSquare />, onSelect: returnToTabs }]
                : []),
              {
                label: 'Open in new window',
                icon: <ArrowUpRight />,
                onSelect: () =>
                  window.open(chatLink(chat.id), '_blank', 'popup,noopener,width=1040,height=790'),
              },
            ]}
          />
        </div>
        {!!jobs.length && (
          <div className="rk-jobs">
            {jobs.map((t) => (
              <button
                type="button"
                className="rk-row rk-job"
                key={t.id}
                title={[
                  t.title,
                  liveLine(t, state),
                  ...relatedQuestions(t, state).map((d) => d.question),
                ]
                  .filter(Boolean)
                  .join(' · ')}
                onClick={() => open('rink', t.rink + '/activity/' + t.id)}
              >
                <WorkIcon run={t} size={14} />
                <WorkLine run={t} />
              </button>
            ))}
          </div>
        )}
      </div>
    )
  }
  return (
    <nav className="rk-rail" aria-label="Workspace">
      <div className="rk-brand" />
      <div
        className="rk-rail-scroll"
        ref={scroll}
        onScroll={({ currentTarget }) =>
          currentTarget.toggleAttribute('data-scrolled', currentTarget.scrollTop > 0)
        }
      >
        {place.workspaces.length > 1 && (
          <div className="rk-workspace-switch">
            <WorkspaceSwitch />
          </div>
        )}
        <div className="rk-rail-main">
          <ViewLink
            view="search"
            extra={
              <kbd>
                <Command size={11} /> K
              </kbd>
            }
          />
          <ViewLink view="library" active={destination === 'library'} />
          <ViewLink
            view="needs"
            active={destination === 'needs'}
            extra={pending ? <small>{pending}</small> : null}
          />
        </div>
        <section aria-label="Rinks">
          <div className="rk-section">
            <span>Rinks</span>
            <button
              className="rk-icon"
              type="button"
              aria-label="New Rink"
              title="New Rink"
              onClick={() => open('create')}
            >
              <Plus size={16} />
            </button>
            <button
              className="rk-icon"
              type="button"
              aria-label="New chat"
              title="New chat"
              aria-keyshortcuts="Meta+N"
              onClick={() => open('new')}
            >
              <SquarePen size={16} />
            </button>
          </div>
          {state.rinks.map((r) => {
            const main = mains.get(r.id)
            const chats = topics.get(r.id)
            return (
              <div key={r.id}>
                {main && row(main, r)}
                {chats && <div className="rk-topics">{chats.reverse().map((c) => row(c))}</div>}
              </div>
            )
          })}
        </section>
        <section aria-label="Groups">
          <div className="rk-section">
            <span>Groups</span>
            <button
              type="button"
              className="rk-icon"
              aria-label="New group"
              title="New group"
              onClick={() => open('group')}
            >
              <UserRoundPlus size={17} />
            </button>
          </div>
          {groups.reverse().map((c) => row(c))}
        </section>
        {state.messages.some((m) => m.pinned) && (
          <section aria-label="Pinned messages">
            <div className="rk-section">
              <span>Pinned</span>
            </div>
            {state.messages
              .filter((m) => m.pinned)
              .map((m) => (
                <button
                  key={m.id}
                  className="rk-row"
                  title={m.body || state.chats.find((c) => c.id === m.chat)?.title}
                  onClick={() => goChat(m.chat, m.id)}
                >
                  <Bookmark size={17} />
                  <span>{m.body || state.chats.find((c) => c.id === m.chat)?.title}</span>
                </button>
              ))}
          </section>
        )}
      </div>
      <div className="rk-rail-end">
        {place.instanceOwner && (
          <ViewLink view="connections" active={destination === 'connections'} />
        )}
        <ViewLink view="bookmarks" active={destination === 'bookmarks'} />
        <ViewLink view="settings" active={destination === 'settings'} />
      </div>
    </nav>
  )
}

export function NewDialog({
  view,
  id,
  after,
}: {
  view: 'create' | 'new' | 'group'
  id?: string
  after: (id: string) => void
}) {
  const { close, state, rink, refresh, models, providers, refreshModels } = useApp()
  const [adding, add] = useState(false)
  const [title, set] = useState(''),
    [failure, fail] = useState(''),
    [busy, wait] = useState(false)
  const [members, pick] = useState([id ?? rink.id])
  const [kind, change] = useState(view === 'group' ? 'group' : 'chat')
  async function created(chat: string) {
    await refresh()
    after(chat)
  }
  const create = (
    <CreateRink
      previous={state.rinks}
      models={models}
      providers={providers}
      refreshModels={refreshModels}
      after={async (chat, member) => {
        if (!adding) return created(chat)
        await refresh()
        pick((list) => [...list, member.id])
        add(false)
      }}
    />
  )
  return (
    <Dialog title={views[view][0]} open onClose={close}>
      {view === 'create' ? (
        create
      ) : (
        <form
          className="rk-stack"
          onSubmit={async (e) => {
            e.preventDefault()
            if (busy) return
            wait(true)
            try {
              const chat = await post<Chat>('chats', {
                title: title.trim() || undefined,
                members,
                kind,
              })
              await created(chat.id)
            } catch (err) {
              fail(describe(err))
            } finally {
              wait(false)
            }
          }}
        >
          <TextField
            label={kind === 'group' ? 'Group name' : 'Topic'}
            placeholder={kind === 'group' ? 'Weekend plans' : 'New conversation'}
            value={title}
            onChange={(e) => set(e.target.value)}
          />
          {view === 'group' ? (
            <div className="rk-stack">
              <div>
                {state.rinks.map((r) => (
                  <label key={r.id} className="rk-row">
                    <Mark rink={r} size={18} decorative />
                    <span>{rinkName(r, state.rinks)}</span>
                    <input
                      type="checkbox"
                      checked={members.includes(r.id)}
                      onChange={(e) =>
                        pick(
                          e.target.checked ? [...members, r.id] : members.filter((t) => t !== r.id),
                        )
                      }
                    />
                  </label>
                ))}
              </div>
              <button type="button" className="rk-command" onClick={() => add(true)}>
                <Plus size={15} aria-hidden /> Create another Rink
              </button>
              <small>
                Everyone selected can read this group. Mention a Rink to choose who answers.
              </small>
            </div>
          ) : (
            <>
              <div className="rk-field">
                <span aria-hidden>Rink</span>
                <Select
                  label="Rink"
                  block
                  value={members[0]}
                  onChange={(id) => pick([id])}
                  options={state.rinks.map((r) => ({
                    value: r.id,
                    label: rinkName(r, state.rinks),
                    icon: <Mark rink={r} size={16} decorative />,
                  }))}
                />
              </div>
              <div className="rk-field">
                <span aria-hidden>Context</span>
                <Select
                  label="Context"
                  block
                  value={kind}
                  onChange={change}
                  options={[
                    { value: 'chat', label: 'Use this Rink’s memory' },
                    { value: 'isolated', label: 'Isolated conversation' },
                    { value: 'temporary', label: 'Temporary conversation' },
                  ]}
                />
              </div>
              {kind !== 'chat' && (
                <small>
                  Private memory and other conversations stay out of this chat. Your messages remain
                  available here.
                </small>
              )}
            </>
          )}
          {failure && <p role="alert">{failure}</p>}
          <footer>
            <Button disabled={busy || !members.length} type="submit">
              {view === 'group' ? 'Create group' : 'Start conversation'}
            </Button>
          </footer>
        </form>
      )}
      {adding && (
        <Dialog title={views.create[0]} open onClose={() => add(false)}>
          {create}
        </Dialog>
      )}
    </Dialog>
  )
}

/** Each typed word must appear in the label, in any order: "new chat atlas" finds "Start a new chat with Atlas". */
export function matchesWords(label: string, query: string) {
  const text = label.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word))
}
const SNIPPET = 120
/** The part of a message around the first match, as plain text with the matches marked. */
function Snippet({ message: m, query }: { message: Message; query: string }) {
  const words = query.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const match = new RegExp('(' + words.join('\\s+') + ')', 'iu')
  const plain = (text: string) =>
    (m.role === 'assistant' ? summaryText(text) : text)
      .replace(/[\u2500-\u257f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const prose = plain(
    m.body
      .replace(/^ *(```|~~~)[^]*?(^ *\1.*$|$(?![^]))/gm, '')
      .replace(/^ *\|.*$/gm, '')
      .replace(/^ *#+ +(.*?)[ .:]*$/gm, '$1: '),
  )
  // Sentences read best. Code and tables show only when the match is there.
  const texts = [prose, plain(m.body), m.body]
  const text = texts.find((t) => match.test(t)) ?? (prose || plain(m.body))
  const at = Math.max(0, text.search(match))
  const found = text.match(match)?.[0].length ?? 0
  // Start at the sentence when it begins nearby, otherwise at a word.
  const sentence = text.slice(0, at).search(/(?<=[.!?:…]\s)[^.!?:…]*$/)
  let from = at - sentence <= 60 ? Math.max(0, sentence) : text.indexOf(' ', at - 40) + 1
  if (at <= 60 && sentence < 0) from = 0
  if (from > at) from = at
  let to = Math.max(from + SNIPPET, at + found)
  if (to < text.length) {
    const space = text.lastIndexOf(' ', to)
    if (space >= at + found) to = space
  }
  return (
    <span className="rk-snippet">
      {from > 0 && '…'}
      {text
        .slice(from, to)
        .split(new RegExp(match.source, 'giu'))
        .map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}
      {to < text.length && '…'}
    </span>
  )
}
export const messageAction = (message: string, action: 'follow') =>
  window.dispatchEvent(new CustomEvent('rinkie:message-action', { detail: { message, action } }))

export function CommandBar({
  port,
  pick,
}: {
  port: RefObject<ComposerPort | null>
  pick: NavProps['pick']
}) {
  const { state, close, open, goChat, active, rink: current, toast, refresh } = useApp()
  const [query, set] = useState('')
  const q = query.trim().toLowerCase()
  const has = (s: string) => matchesWords(s, q)
  const mainOf = (r: Rink) => state.chats.find((c) => c.kind === 'main' && c.members.includes(r.id))
  const latest = state.messages.findLast(
    (m) => m.chat === active.id && m.role !== 'event' && !isDeleted(m),
  )
  // Commands are phrased as actions so a short request finds them.
  const actions = [
    ...(latest
      ? [
          {
            id: 'action:follow',
            label: 'Schedule a follow-up on this conversation',
            detail: active.title,
            icon: <CalendarClock size={16} />,
            onSelect: () => {
              close()
              goChat(active.id, latest.id)
              requestAnimationFrame(() => messageAction(latest.id, 'follow'))
            },
          },
        ]
      : []),
    ...state.rinks.flatMap((r) => {
      const main = mainOf(r)
      const mark = <Mark rink={r} size={16} decorative />
      return [
        ...(main
          ? [
              {
                id: 'action:switch:' + r.id,
                label: 'Switch to ' + rinkName(r, state.rinks),
                detail: 'Conversation',
                icon: mark,
                onSelect: () => goChat(main.id),
              },
            ]
          : []),
        {
          id: 'action:new:' + r.id,
          label: 'Start a new chat with ' + rinkName(r, state.rinks),
          detail: 'Rink',
          icon: <SquarePen size={16} />,
          onSelect: () => open('new', r.id),
        },
        ...(['library', 'routines', 'skills', 'settings'] as const).map((area) => ({
          id: 'action:' + area + ':' + r.id,
          label: 'Open ' + rinkName(r, state.rinks) + '’s ' + area,
          detail: 'Rink',
          icon: mark,
          onSelect: () => open('rink', r.id + '/' + area),
        })),
      ]
    }),
    ...state.computers.flatMap((c) => [
      {
        id: 'action:watch:' + c.id,
        label: 'Open ' + computerName(c, state) + ' screen in a new window',
        detail: 'Computer',
        icon: <Monitor size={16} />,
        onSelect: () => {
          close()
          openScreenWindow(c.id, active.id)
        },
      },
    ]),
    ...(['activity', 'library', 'settings', 'computers', 'needs'] as View[]).map((v) => ({
      id: 'action:go:' + v,
      label: 'Go to ' + views[v][0],
      icon: (() => {
        const Icon = views[v][1]
        return <Icon size={16} />
      })(),
      onSelect: () => open(v),
    })),
  ]
  const items = [
    ...(
      [
        ['New tab', 'tab', Plus],
        ['Open to the side', 'side', PanelRight],
        ['Split view', 'split', Columns2],
      ] as const
    )
      .filter(([label]) => has(label))
      .map(([label, placement, Icon]) => ({
        id: 'command:' + placement,
        label,
        icon: <Icon size={16} />,
        onSelect: () => {
          close()
          pick(placement)
        },
      })),
    ...(
      [
        'new',
        'create',
        'group',
        'activity',
        'needs',
        'library',
        'computers',
        'connections',
        'bookmarks',
        ...settingsViews.filter((s) => s !== 'connections'),
        'settings',
      ] as View[]
    )
      .map((v) => {
        const [label, Icon] = views[v]
        return {
          id: 'command:' + v,
          label,
          icon: <Icon size={16} />,
          onSelect: () => open(v),
        }
      })
      .filter((i) => has(i.label)),
    ...state.rinks
      .filter((r) => has(rinkName(r, state.rinks)))
      .map((r) => ({
        id: 'rink:' + r.id,
        label: rinkName(r, state.rinks),
        detail: 'Rink',
        icon: <Mark rink={r} size={16} decorative />,
        onSelect: () => open('rink', profileDetail(state.device, r.id)),
      })),
    ...state.computers
      .filter((c) => has(computerName(c, state)))
      .map((c) => ({
        id: 'computer:' + c.id,
        label: computerName(c, state),
        detail: 'Computer',
        icon: <Monitor size={16} />,
        onSelect: () => open('computers', c.id),
      })),
    ...(q ? actions.filter((a) => has(a.label)) : []),
    ...state.chats
      .filter((c) => has(c.title))
      .map((c) => ({
        id: 'chat:' + c.id,
        label: c.title,
        icon: <MessageSquare size={16} />,
        detail: 'Conversation',
        onSelect: () => goChat(c.id),
      })),
    ...[...new Map(state.files.map((f) => [f.file, f])).values()]
      .filter((f) => has(f.name))
      .map((f) => ({
        id: 'file:' + f.file,
        label: f.name,
        detail: 'Library',
        icon: <FolderOpen size={16} />,
        onSelect: () => open('library', f.file),
      })),
    ...state.routines
      .filter((r) => has(r.title))
      .map((r) => ({
        id: 'routine:' + r.id,
        label: r.title,
        detail: 'Routine',
        icon: <Clock3 size={16} />,
        onSelect: () => open('rink', r.rink + '/routines/' + r.id),
      })),
    ...(q
      ? [...state.messages]
          .reverse()
          .filter((m) => m.body.toLowerCase().includes(q))
          .map((m) => ({
            id: 'message:' + m.id,
            // SearchList shows its label as given. Only its type expects plain text.
            label: (<Snippet message={m} query={q} />) as unknown as string,
            icon: <MessageSquare size={16} />,
            detail: state.chats.find((c) => c.id === m.chat)?.title,
            onSelect: () => goChat(m.chat, m.id),
          }))
      : []),
    // Anything else goes to a Rink as a request. It decides what to do with its own tools.
    ...(q
      ? [current, ...state.rinks.filter((r) => r.id !== current.id)].flatMap((r) => {
          const main = mainOf(r)
          return main
            ? [
                {
                  id: 'ask:' + r.id,
                  label: 'Ask ' + rinkName(r, state.rinks) + ': “' + query.trim() + '”',
                  detail: 'Request',
                  icon: <Mark rink={r} size={16} decorative />,
                  onSelect: () => {
                    close()
                    goChat(main.id)
                    void submitMessage({
                      id: crypto.randomUUID(),
                      chat: main.id,
                      body: query.trim(),
                    })
                      .then(refresh)
                      .catch((e) => toast(describe(e)))
                  },
                },
              ]
            : []
        })
      : []),
    ...(q
      ? [
          {
            id: 'compose',
            label: 'Add “' + query + '” to message',
            detail: 'Compose',
            icon: <ArrowUpRight size={16} />,
            onSelect: () => {
              close()
              requestAnimationFrame(() => port.current?.write(query))
            },
          },
        ]
      : []),
  ]
  return (
    <Dialog title="Search and commands" open onClose={close}>
      <SearchList
        label="Search and commands"
        placeholder="Search, or say what to do"
        query={query}
        onQuery={set}
        items={items}
      />
    </Dialog>
  )
}
/** A window opened for one Computer's screen shows only that Computer. */
export const singleScreen = () => {
  const params = new URLSearchParams(location.search)
  return params.get('single') === '1' && params.get('panel') === 'computers'
}
/** A single Computer screen in its own window, without the Computers switcher. */
export function openScreenWindow(computer: string, chat: string) {
  window.open(
    '/?panel=computers&detail=' +
      encodeURIComponent(computer) +
      '&single=1#' +
      encodeURIComponent(chat),
    '_blank',
    'popup,noopener,width=960,height=640',
  )
}
export function Rename({ chat, close }: { chat: Chat; close: () => void }) {
  const { refresh } = useApp()
  const [value, set] = useState(chat.title)
  const [error, fail] = useState('')
  return (
    <Dialog open title="Rename conversation" onClose={close}>
      <form
        className="rk-stack"
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            await api('chats/' + chat.id, 'PATCH', { title: value.trim() })
            await refresh()
            close()
          } catch (err) {
            fail(describe(err))
          }
        }}
      >
        <TextField label="Title" value={value} onChange={(e) => set(e.target.value)} />
        {error && <p role="alert">{error}</p>}
        <footer>
          <Button disabled={!value.trim()} type="submit">
            Rename
          </Button>
        </footer>
      </form>
    </Dialog>
  )
}
