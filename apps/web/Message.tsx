import { profileDetail } from './profile/navigation.ts'
import { rinkName, rinkNameById } from './profile/types.ts'
import { Component, useEffect, useRef, useState, type RefObject, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ActionMenu,
  Button,
  Dialog,
  IconButton,
  SearchList,
  type ActionMenuItem,
  type ActionMenuProps,
} from '@ghoul/ui'
import {
  Activity,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  CalendarClock,
  ChevronRight,
  Copy,
  Eraser,
  Ellipsis,
  Forward,
  GitBranch,
  Link2,
  MessageSquare,
  MessagesSquare,
  PenLine,
  Pin,
  Quote,
  RefreshCw,
  Reply,
  Search,
  SmilePlus,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { Chat, Message, Part, Ref, Rink, Rule } from '../../packages/contracts/index.ts'
import { api, describe, deviceZone, post, submitMessage, useApp } from './client.ts'
import { cite, type ComposerPort } from './editor.ts'
import { Mark } from './Mark.tsx'
import { MessageBody } from './References.tsx'
import { Markdown, Rich, summaryText } from './rich/index.tsx'
import { Lookups } from './Lookups.tsx'
import { elapsed } from './Runs.tsx'
import { readAloud, stopReading, useReadingAloud } from './voice/readAloud.ts'
import { kindOf } from './library/kinds.ts'
import { Attachment, isImage, Photos } from './library/index.tsx'
import { DateTimeField, Disclosure, Select } from './ghoul/index.ts'
import { useAuthor } from './workspaces/place.tsx'

/** Only explicit @ references to unambiguous members become links. Code and URLs stay literal. */
export function Answer({ body }: { body: string }) {
  const { state, active, open } = useApp()
  if (active.members.length < 2 || !body.includes('@')) return <Markdown body={body} />
  const members = state.rinks.filter((r) => active.members.includes(r.id))
  const unique = members
    .filter((r) => members.filter((t) => t.name === r.name).length === 1)
    .sort((a, b) => b.name.length - a.name.length)
  function render(text: string) {
    const parts: ReactNode[] = []
    let start = 0
    for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
      if (at < start || (at && /[\p{L}\p{N}_@]/u.test(text[at - 1]))) continue
      const rink = unique.find(
        (r) =>
          text.startsWith(r.name, at + 1) &&
          !/[\p{L}\p{N}_]/u.test(text[at + r.name.length + 1] ?? ''),
      )
      if (!rink) continue
      parts.push(
        text.slice(start, at),
        <button
          type="button"
          key={at}
          className="rk-token-link"
          data-type="mention"
          onClick={() => open('rink', profileDetail(state.device, rink.id))}
        >
          <Mark rink={rink} size={16} decorative />
          <span className="rk-at">@</span>
          {rink.name}
        </button>,
      )
      start = at + rink.name.length + 1
    }
    return [...parts, text.slice(start)]
  }
  return <Markdown body={body} renderText={render} />
}

class CardBoundary extends Component<{ card: Part; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <section className="rk-card-error" role="alert">
        <span>Couldn’t display this card.</span>
        <button
          className="rk-command"
          type="button"
          onClick={() => this.setState({ failed: false })}
        >
          Try again
        </button>
        <Disclosure summary="View card data">
          <pre>{JSON.stringify(this.props.card, null, 2)}</pre>
        </Disclosure>
      </section>
    )
  }
}
type Port = RefObject<ComposerPort | null>
export function Parts({
  parts,
  message,
  port,
  inline = false,
}: {
  parts: Part[]
  message?: Message
  port: Port
  inline?: boolean
}) {
  const { state, toast, refresh } = useApp()
  async function choice(value: string, part: number, option: number) {
    if (!message) {
      port.current?.write(value)
      return false
    }
    const chat = state.chats.find((c) => c.id === message.chat)
    return submitMessage({
      id: crypto.randomUUID(),
      chat: message.chat,
      ...port.current?.choices(),
      reply: message.id,
      body: value,
      choice: { part, option },
      targets: message.rink && chat?.members.includes(message.rink) ? [message.rink] : undefined,
    })
      .then(refresh)
      .then(() => true)
      .catch((e) => {
        toast(describe(e))
        return false
      })
  }
  const photo = (p?: Part): p is Extract<Part, { type: 'file' }> =>
    p?.type === 'file' && isImage(state.files, p)
  // MessageBody already links these exact versions. Keep playable media
  // and photo previews, and retain the original part indices for choices.
  const key = (p: Ref) => p.file + ':' + p.version
  const linked = new Set<string>()
  if (inline)
    for (const part of parts)
      if (part.type === 'file' && part.at !== undefined) linked.add(key(part))
  const previews = new Set<string>()
  const visible = linked.size
    ? parts.map((p) => {
        if (p.type !== 'file' || !linked.has(key(p))) return p
        const file = state.files.find((f) => f.file === p.file && f.version === p.version)
        if (file && !['image', 'video', 'audio'].includes(kindOf(file))) return
        if (previews.has(key(p))) return
        previews.add(key(p))
        return p
      })
    : parts
  return visible.map((p, i) => {
    if (!p || p.type === 'mention') return null
    if (p.type === 'quote') return p.at === undefined && <blockquote key={i}>{p.text}</blockquote>
    if (p.type === 'file') {
      if (!photo(p) || !(photo(visible[i - 1]) || photo(visible[i + 1])))
        return <Attachment key={i} value={p} />
      if (photo(visible[i - 1])) return null
      let end = i + 1
      while (photo(visible[end])) end++
      return <Photos key={i} values={visible.slice(i, end).filter(photo)} />
    }
    return (
      <CardBoundary key={i} card={p}>
        <Rich
          card={p}
          selected={
            p.type === 'choice' && message
              ? state.messages.findLast(
                  (m) => m.chat === message.chat && m.reply === message.id && m.choice?.part === i,
                )?.choice?.option
              : undefined
          }
          onChoose={(value, option) => choice(value, i, option)}
          onReference={(t, label) => {
            if (message) port.current?.add({ ...cite(message, t), label })
            else port.current?.write(t)
          }}
        />
      </CardBoundary>
    )
  })
}
export const chatLink = (id: string, msg?: string) =>
  location.origin + '/#' + encodeURIComponent(id) + (msg ? '/' + encodeURIComponent(msg) : '')
type Props = { chat: Chat; message: Message; port: Port; openThread: (id: string) => void }
type Modal =
  'actions' | 'edit' | 'retry' | 'forward' | 'remember' | 'branch' | 'forget' | 'delete' | 'follow'
/** Reactions and deletion arrive with each message from the Instance. */
export type Acted = Message & {
  reactions?: { by: string; emoji: string }[]
  deleted?: string | null
}
export const isDeleted = (m: Message) => !!(m as Acted).deleted
export const followUps = (routines: Rule[], message: string) =>
  routines.filter(
    (r) => (r as Rule & { source?: string | null }).source === message && r.enabled && r.next_at,
  )
const reactions = [
  ['👍', 'Thumbs up'],
  ['❤️', 'Heart'],
  ['😂', 'Laughing'],
  ['🎉', 'Celebrate'],
  ['🤔', 'Thinking'],
  ['👀', 'Looking'],
] as const
/** The earliest value a datetime-local input accepts: the next minute on this device. */
function nextMinute() {
  const d = new Date(Date.now() + 60_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export function when(at: string | Date) {
  return new Date(at).toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}
export function Author({ rink }: { rink: Rink }) {
  const { open, state } = useApp()
  const name = rinkName(rink, state.rinks)
  return (
    <button
      type="button"
      className="rk-author"
      aria-label={name + ' profile'}
      title={name}
      onClick={() => open('rink', profileDetail(state.device, rink.id))}
    >
      <Mark rink={rink} size={26} decorative />
    </button>
  )
}
export function MessageTime({ at }: { at: string }) {
  const date = new Date(at)
  return (
    <time dateTime={at} title={date.toLocaleString()}>
      {date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
    </time>
  )
}
export function Entry({ chat, message: m, port, openThread }: Props) {
  const { state, open, refresh, goChat, toast } = useApp()
  const reading = useReadingAloud()
  const rink =
    state.rinks.find((r) => r.id === m.rink) ?? state.rinks.find((r) => r.id === chat.members[0])!
  const displayName = rinkName(rink, state.rinks)
  const [dialog, show] = useState<Modal>()
  const [value, set] = useState('')
  const [error, fail] = useState(''),
    [busy, work] = useState(false)
  const [selection, mark] = useState<{ text: string; x: number; y: number }>()
  const [note, setNote] = useState('')
  const [responder, setResponder] = useState('')
  const anchor = useRef<HTMLElement>(null)
  // What the reply used stays folded, unless something in it didn't go through.
  const source = m.role === 'assistant' && m.run && state.runs.find((run) => run.id === m.run)
  const worked =
    source && source.lookups?.length && chat.kind !== 'group' && chat.members.length < 2
      ? source
      : undefined
  const [opened, showSteps] = useState<boolean>()
  const steps =
    opened ??
    !!worked?.lookups?.some((l) => ['error', 'not_sent', 'unknown', 'declined'].includes(l.state))
  const user = m.role === 'user'
  const author = useAuthor(m)
  const group = chat.kind === 'group' || chat.members.length > 1
  const target = state.messages.find((row) => row.id === m.reply)
  const thread = state.chats.filter((c) => c.kind === 'thread' && !c.branch && c.origin === m.id)
  const body =
    m.body ||
    m.parts
      .map((p) =>
        p.type === 'mention'
          ? '@' + p.label
          : p.type === 'quote'
            ? p.text
            : p.type === 'file'
              ? state.files.find((f) => f.file === p.file)?.name
              : p.title,
      )
      .join('\n')
  function ask(type: Modal, initial = '') {
    show(type)
    set(initial)
    fail('')
  }
  function copy(text: string) {
    void navigator.clipboard
      .writeText(text)
      .then(() => toast('Copied'))
      .catch(() => toast('Clipboard unavailable. Select the text to copy it.'))
  }
  async function mutate(action: () => Promise<unknown>) {
    if (busy) return
    work(true)
    try {
      await action()
      show(undefined)
      await refresh()
    } catch (e) {
      if (dialog) fail(describe(e))
      else toast(describe(e))
    } finally {
      work(false)
    }
  }
  async function fork(kind: 'thread' | 'branch') {
    const row = await post<Chat>('chats', {
      kind: kind === 'thread' ? 'thread' : chat.kind === 'main' ? 'chat' : chat.kind,
      members: chat.members,
      origin: m.id,
      branch: kind === 'branch',
      title: kind === 'thread' ? chat.title + ' · Thread' : value,
    })
    await refresh()
    if (kind === 'thread') openThread(row.id)
    else goChat(row.id)
  }
  async function revise() {
    const { chat: id } = await post<{ chat: string }>(
      'messages/' + (user ? m.id : m.reply) + '/revise',
      user ? { body: value, zone: deviceZone() } : { target: m.rink },
    )
    await refresh()
    goChat(id)
  }
  function reference(text?: string) {
    mark(undefined)
    window.getSelection()?.removeAllRanges()
    port.current?.add(cite(m, text))
  }
  const threads = thread.map((t) => {
    const count = state.messages.filter((row) => row.chat === t.id && row.role !== 'event').length
    return {
      label: t.title,
      detail: count + (count === 1 ? ' reply' : ' replies'),
      onSelect: () => openThread(t.id),
    }
  })
  const firstThread = threads[0]
  const threadButton = firstThread && (
    <div className="rk-threads">
      {threads.length === 1 ? (
        <IconButton
          size="small"
          variant="quiet"
          label={'Open thread · ' + firstThread.detail}
          title={firstThread.label + ' · ' + firstThread.detail}
          onClick={firstThread.onSelect}
        >
          <MessageSquare size={16} />
        </IconButton>
      ) : (
        <ActionMenu
          size="small"
          label={'Open thread · ' + threads.length + ' threads'}
          trigger={<MessagesSquare size={16} />}
          items={threads}
        />
      )}
    </div>
  )
  const mine = ((m as Acted).reactions ?? []).filter((r) => r.by === 'owner').map((r) => r.emoji)
  function react(emoji: string, on = !mine.includes(emoji)) {
    void mutate(() => api('messages/' + m.id, 'PATCH', { reaction: { emoji, on } }))
  }
  const reactItems: ActionMenuItem[] = reactions.map(([emoji, name]) => ({
    label: emoji + '  ' + name,
    selected: mine.includes(emoji),
    onSelect: () => react(emoji),
  }))
  const scheduled = followUps(state.routines, m.id)
  const items: ActionMenuItem[] = [
    { label: 'Reply', icon: <Reply />, onSelect: () => port.current?.reply(m.id) },
    { label: 'Add to prompt', icon: <Quote />, onSelect: () => reference() },
    { label: 'Copy', icon: <Copy />, onSelect: () => copy(body) },
    { label: 'Copy link', icon: <Link2 />, onSelect: () => copy(chatLink(chat.id, m.id)) },
    {
      label: m.pinned ? 'Unpin' : 'Pin',
      icon: <Pin />,
      onSelect: () => void mutate(() => api('messages/' + m.id, 'PATCH', { pinned: !m.pinned })),
    },
    {
      label: m.bookmarked ? 'Remove bookmark' : 'Bookmark',
      icon: <Bookmark />,
      onSelect: () =>
        void mutate(() => api('messages/' + m.id, 'PATCH', { bookmarked: !m.bookmarked })),
    },
    ...(threads.length > 1
      ? threads.map((t, i) => ({
          ...t,
          label: 'Open thread · ' + t.label,
          separator: i === 0,
          icon: <MessageSquare />,
        }))
      : [
          {
            separator: true,
            label: firstThread ? 'Open thread' : 'Reply in thread',
            icon: <MessageSquare />,
            onSelect: firstThread?.onSelect ?? (() => void mutate(() => fork('thread'))),
          },
        ]),
    {
      label: 'Branch from here',
      icon: <GitBranch />,
      onSelect: () => ask('branch', chat.title + ' · Branch'),
    },
    { label: 'Forward text', icon: <Forward />, onSelect: () => ask('forward') },
    {
      label: 'Schedule a follow-up',
      icon: <CalendarClock />,
      onSelect: () => {
        setNote('')
        setResponder(m.rink && chat.members.includes(m.rink) ? m.rink : chat.members[0])
        ask('follow', nextMinute())
      },
    },
    ...scheduled.map((r) => ({
      label: 'Follow-up · ' + when(r.next_at!),
      icon: <CalendarClock />,
      onSelect: () => open('rink', r.rink + '/routines/' + r.id),
    })),
  ]
  if (m.role === 'user')
    items.push({
      label: 'Edit in a branch',
      icon: <PenLine />,
      onSelect: () => ask('edit', m.body),
    })
  if (!user && target?.role === 'user')
    items.push({
      label: 'Try again in a branch',
      icon: <RefreshCw />,
      onSelect: () => ask('retry'),
    })
  if (m.run)
    items.push({
      separator: true,
      label: 'Inspect activity',
      icon: <Activity />,
      onSelect: () => open('activity', m.run!),
    })
  // Forget removes what was remembered from this message. The message itself stays.
  const remembered = state.memories.filter((memory) => memory.source === m.id)
  if (remembered.length)
    items.push({
      label: 'Forget what was remembered',
      icon: <Eraser />,
      onSelect: () => ask('forget'),
    })
  if (!chat.temporary)
    items.push({
      separator: !m.run,
      label: 'Save to ' + displayName + '’s memory',
      icon: <BookOpen />,
      onSelect: () => ask('remember', body),
    })
  if ('speechSynthesis' in window)
    items.push(
      reading === m.id
        ? { label: 'Stop reading', icon: <VolumeX />, onSelect: stopReading }
        : {
            label: 'Read aloud',
            icon: <Volume2 />,
            onSelect: () =>
              readAloud(m.id, user ? body : summaryText(body), () =>
                toast('Could not read aloud. The message is still here.'),
              ),
          },
    )
  items.push({
    separator: true,
    label: 'Delete message',
    icon: <Trash2 />,
    onSelect: () => ask('delete'),
  })
  // The menu leaves out what the buttons beside it already do. Touch shows no buttons.
  const buttons = new Set(['Reply', 'Add to prompt', 'Copy'])
  const direct = new Set([
    'Pin',
    'Unpin',
    'Bookmark',
    'Remove bookmark',
    'Reply in thread',
    'Open thread',
    'Stop reading',
  ])
  const touch = matchMedia('(hover: none)').matches
  const beside = items.filter((i) => buttons.has(i.label))
  const main = items.filter((i) => direct.has(i.label) || i.label.startsWith('Open thread · '))
  const more = items.filter(
    (i) => !beside.includes(i) && !main.includes(i) && i.label !== 'Delete message',
  )
  const menu: ActionMenuProps['items'] = [
    ...(touch ? [...beside, { label: 'React', icon: <SmilePlus />, panel: reactItems }] : []),
    ...main.map((i, n) => ({ ...i, separator: touch && n === 0 })),
    {
      label: 'More',
      panelTitle: 'More actions',
      icon: <Ellipsis />,
      panel: more.map((i) => ({ ...i, separator: false })),
    },
    ...(touch
      ? []
      : [
          {
            label: 'Find action',
            icon: <Search />,
            shortcut: '/',
            onSelect: () => ask('actions'),
          },
        ]),
    ...items.filter((i) => i.label === 'Delete message'),
  ]
  function capture() {
    const s = window.getSelection()
    if (
      !s?.rangeCount ||
      s.isCollapsed ||
      !anchor.current?.contains(s.getRangeAt(0).commonAncestorContainer)
    ) {
      mark(undefined)
      return false
    }
    const rect = s.getRangeAt(0).getBoundingClientRect()
    const text = s.toString().trim()
    if (text)
      mark({
        text,
        x: Math.max(10, Math.min(rect.left, window.innerWidth - 212)),
        y: rect.top > 55 ? rect.top - 43 : rect.bottom + 6,
      })
    return !!text
  }
  // The command bar can open this message's follow-up dialog.
  useEffect(() => {
    function onAction(e: Event) {
      const { message, action } = (e as CustomEvent<{ message: string; action: string }>).detail
      if (message !== m.id || action !== 'follow') return
      setNote('')
      setResponder(m.rink && chat.members.includes(m.rink) ? m.rink : chat.members[0])
      ask('follow', nextMinute())
    }
    window.addEventListener('rinkie:message-action', onAction)
    return () => window.removeEventListener('rinkie:message-action', onAction)
  })
  useEffect(() => {
    if (!selection) return
    function reset() {
      mark(undefined)
    }
    window.addEventListener('scroll', reset, true)
    document.addEventListener('selectionchange', reset)
    return () => {
      window.removeEventListener('scroll', reset, true)
      document.removeEventListener('selectionchange', reset)
    }
  }, [selection])
  const glyph = (kind: 'quote' | 'copy') =>
    kind === 'quote' ? <Quote size={15} /> : <Copy size={15} />
  const title = {
    actions: 'Message actions',
    remember: 'Save to memory',
    forget: 'Forget what was remembered',
    edit: 'Edit in a branch',
    retry: 'Try again in a branch',
    forward: 'Forward text',
    branch: 'Branch from here',
    delete: 'Delete message?',
    follow: 'Schedule a follow-up',
  }
  // `/` finds every action, including each reaction.
  const searchable = [
    ...items,
    ...reactItems.map((i) => ({
      ...i,
      label: (i.selected ? 'Remove reaction ' : 'React with ') + i.label,
      icon: <SmilePlus />,
    })),
  ]
  const matches = searchable.filter((i) => i.label.toLowerCase().includes(value.toLowerCase()))
  const correction = user && m.correction && state.runs.find((run) => run.id === m.run)
  const origin = m.role === 'event' && target?.id === chat.origin ? target : undefined
  const linked = !origin && m.reply && (user || m.role === 'event') && target
  const copiedReply =
    m.role === 'event' &&
    m.rink &&
    linked &&
    linked.role === 'event' &&
    linked.reply === chat.origin
  const sourceText =
    linked &&
    (isDeleted(linked)
      ? 'Deleted message'
      : (linked.role === 'assistant' ? summaryText(linked.body) : linked.body) || 'Attachment')
  const sourceName = linked && (rinkNameById(linked.rink, state.rinks) ?? 'you')
  const reacted = mine.map((emoji) => (
    <button
      key={emoji}
      type="button"
      className="rk-reaction"
      aria-label={'Remove your ' + emoji + ' reaction'}
      title={'Remove your ' + emoji + ' reaction'}
      onClick={() => react(emoji, false)}
    >
      {emoji}
    </button>
  ))
  // In a Group, the thread and your reaction sit beside the answer they belong to.
  const besideBubble =
    group && m.role === 'assistant' && !!m.body && (!!threadButton || mine.length > 0)
  const inline = user || origin?.role === 'user'
  const content = inline
    ? m.body && <MessageBody message={m} />
    : m.body && <Answer body={m.body} />
  // In a Group, cards and files belong to the speaker's turn, beside its avatar. Yours
  // line up under your bubble.
  const turnParts = group || user
  const parts = <Parts parts={m.parts} message={m} port={port} inline={inline && !!m.body} />
  // A deleted message leaves the conversation. Its threads stay reachable.
  if (isDeleted(m))
    return thread.length ? (
      <article data-message={m.id} className="rk-message event">
        <div className="rk-turn">
          <header>
            <span className="rk-muted">Deleted message</span>
            {threadButton}
          </header>
        </div>
      </article>
    ) : null
  return (
    <article
      ref={anchor}
      tabIndex={-1}
      data-message={m.id}
      className={'rk-message ' + m.role}
      onMouseUp={capture}
      onKeyUp={(e) => {
        if (e.shiftKey) capture()
      }}
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('a,button,input,textarea')) return
        e.preventDefault()
        if (!capture()) ask('actions')
      }}
      onKeyDown={(e) => {
        if (e.key === '/' && !dialog) {
          e.preventDefault()
          ask('actions')
        }
      }}
    >
      <div className="rk-turn">
        <header>
          {origin ? (
            <button
              className="rk-origin"
              type="button"
              onClick={() => goChat(origin.chat, origin.id)}
            >
              <span>
                {origin.role === 'user' ? (
                  <strong>You</strong>
                ) : (
                  origin.rink && (
                    <strong>{rinkNameById(origin.rink, state.rinks) ?? displayName}</strong>
                  )
                )}{' '}
                From {state.chats.find((c) => c.id === origin.chat)?.title}
                {'\u00a0'}
                <ArrowUpRight size={13} aria-hidden />
              </span>
            </button>
          ) : user ? (
            author !== 'You' && <strong>{author}</strong>
          ) : copiedReply ? (
            <strong>{displayName}</strong>
          ) : m.role === 'event' ? (
            <span className="rk-muted">From a conversation</span>
          ) : (
            <Author rink={rink} />
          )}
          {correction && (
            <button
              className="rk-command rk-reply-to"
              title={correction.title}
              onClick={() => open('activity', correction.id)}
            >
              Correction ·{' '}
              {(correction.consumed ?? 0) >= m.correction!
                ? 'Received'
                : correction.state === 'stopped'
                  ? 'Stopped'
                  : correction.state === 'failed'
                    ? 'Failed'
                    : 'Queued'}
            </button>
          )}
          {(group || copiedReply) && linked && (
            <button
              type="button"
              className="rk-command rk-reply-to"
              title={sourceText || undefined}
              onClick={() => goChat(linked.chat, linked.id)}
            >
              <Reply size={13} /> Reply to {sourceName}
            </button>
          )}
          {worked && (
            <button
              type="button"
              className="rk-worked"
              aria-expanded={steps}
              onClick={() => showSteps(!steps)}
            >
              Worked for {elapsed(worked.created, m.created)}
              <ChevronRight size={13} aria-hidden />
            </button>
          )}
          {!user && (
            <>
              {!besideBubble && threadButton}
              {m.pinned && <Pin aria-label="Pinned" size={13} />}
              {m.bookmarked && <Bookmark size={13} aria-label="Bookmarked" />}
              {!besideBubble && reacted}
            </>
          )}
        </header>
        {worked && steps && <Lookups run={worked} />}
        {!group && !copiedReply && linked && (
          <button
            type="button"
            className="rk-source"
            onClick={() => goChat(linked.chat, linked.id)}
          >
            <Reply size={14} />
            <span>{sourceText}</span>
          </button>
        )}
        {besideBubble ? (
          <div className="rk-thread-reply">
            <div className="rk-bubble">{content}</div>
            {reacted}
            {threadButton}
          </div>
        ) : group && m.role !== 'event' && m.body ? (
          <div className="rk-bubble">{content}</div>
        ) : (
          content
        )}
        {turnParts && parts}
      </div>
      {!turnParts && parts}
      <div className="rk-foot">
        {user && (
          <div className="rk-foot-marks">
            {reacted}
            {m.pinned && <Pin aria-label="Pinned" size={13} />}
            {m.bookmarked && <Bookmark size={13} aria-label="Bookmarked" />}
            {threadButton}
          </div>
        )}
        <div className="rk-msg-actions">
          <IconButton
            size="small"
            variant="quiet"
            label="Reply"
            title="Reply"
            onClick={() => port.current?.reply(m.id)}
          >
            <Reply size={15} />
          </IconButton>
          <IconButton
            size="small"
            variant="quiet"
            label="Add to prompt"
            title="Add to prompt"
            onClick={() => reference()}
          >
            {glyph('quote')}
          </IconButton>
          <IconButton
            size="small"
            variant="quiet"
            label="Copy"
            title="Copy"
            onClick={() => copy(body)}
          >
            {glyph('copy')}
          </IconButton>
          <span className="rk-quick-react">
            <ActionMenu
              size="small"
              label="React"
              align="end"
              trigger={<SmilePlus size={15} />}
              items={reactItems}
            />
          </span>
          <ActionMenu
            size="small"
            label="Message actions"
            align="end"
            trigger={<Ellipsis size={17} />}
            items={menu}
          />
          <MessageTime at={m.created} />
        </div>
      </div>
      {selection &&
        createPortal(
          <div
            className="rk-selection"
            style={{ left: selection.x, top: selection.y }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button onClick={() => reference(selection.text)}>{glyph('quote')}Add to prompt</button>
            <button onClick={() => copy(selection.text)} aria-label="Copy selection">
              {glyph('copy')}
            </button>
            <button onClick={() => copy(chatLink(chat.id, m.id))} aria-label="Copy message link">
              <Link2 size={15} />
            </button>
          </div>,
          anchor.current!.closest('.rk-app') ?? document.body,
        )}
      {dialog && (
        <Dialog open title={title[dialog]} onClose={() => show(undefined)}>
          {dialog === 'delete' ? (
            <div className="rk-stack">
              <p>
                This removes the message from this conversation. Branches made earlier keep their
                copy.
              </p>
              {(remembered.length > 0 || scheduled.length > 0) && (
                <p className="rk-muted">
                  {[
                    remembered.length > 0 &&
                      (remembered.length === 1
                        ? 'A memory saved from it stays until you forget it.'
                        : remembered.length +
                          ' memories saved from it stay until you forget them.'),
                    scheduled.length > 0 &&
                      'Its scheduled follow-up keeps its own copy. Cancel it in Routines.',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                </p>
              )}
              <footer>
                <Button variant="quiet" onClick={() => show(undefined)}>
                  Cancel
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void mutate(async () => {
                      await api('messages/' + m.id, 'DELETE')
                      toast('Message deleted')
                    })
                  }
                >
                  Delete
                </Button>
              </footer>
            </div>
          ) : dialog === 'follow' ? (
            <form
              className="rk-stack"
              onSubmit={(e) => {
                e.preventDefault()
                void mutate(async () => {
                  await post('messages/' + m.id + '/follow-up', {
                    at: value,
                    zone: deviceZone(),
                    note: note.trim() || undefined,
                    rink: responder || undefined,
                  })
                  const name = rinkNameById(responder, state.rinks) ?? displayName
                  toast(name + ' will follow up ' + when(value))
                })
              }}
            >
              <div className="rk-field">
                <span>When</span>
                <DateTimeField label="When" value={value} onChange={set} />
              </div>
              {chat.members.length > 1 && (
                <div className="rk-field">
                  <span>Who follows up</span>
                  <Select
                    label="Who follows up"
                    value={responder}
                    onChange={setResponder}
                    options={chat.members.map((id) => ({
                      value: id,
                      label: rinkNameById(id, state.rinks) ?? id,
                    }))}
                  />
                </div>
              )}
              <label className="rk-field">
                Note (optional)
                <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              <p className="rk-muted">
                The follow-up arrives in this conversation. You can change or cancel it in Routines.
              </p>
              <footer>
                <Button type="submit" disabled={busy || !value}>
                  Schedule
                </Button>
              </footer>
            </form>
          ) : dialog === 'forget' ? (
            <div className="rk-stack">
              <p className="rk-muted">
                Forgetting removes the memory. This message stays in the conversation.
              </p>
              {remembered.length ? (
                <ul className="rk-forget">
                  {remembered.map((memory) => (
                    <li key={memory.id}>
                      <span>
                        <span>{memory.body}</span>
                        <small className="rk-muted">{rinkNameById(memory.rink, state.rinks)}</small>
                      </span>
                      <Button
                        size="small"
                        variant="quiet"
                        disabled={busy}
                        aria-label={'Forget “' + memory.body + '”'}
                        onClick={async () => {
                          if (busy) return
                          work(true)
                          fail('')
                          try {
                            await api('memories/' + memory.id, 'DELETE')
                            await refresh()
                            if (remembered.length === 1) {
                              show(undefined)
                              const name = rinkNameById(memory.rink, state.rinks)
                              toast(name ? 'Forgotten from ' + name + '’s memory' : 'Forgotten')
                            }
                          } catch (e) {
                            fail(describe(e))
                          } finally {
                            work(false)
                          }
                        }}
                      >
                        Forget
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Nothing from this message is remembered.</p>
              )}
            </div>
          ) : dialog === 'actions' || dialog === 'forward' ? (
            <SearchList
              label={dialog === 'actions' ? 'Find an action' : 'Find a conversation'}
              placeholder={dialog === 'actions' ? 'Find an action' : 'Find a conversation'}
              query={value}
              onQuery={set}
              items={
                dialog === 'actions'
                  ? matches.map((i) => ({
                      id: i.label,
                      label: i.label,
                      icon: i.icon,
                      onSelect: () => {
                        show(undefined)
                        i.onSelect()
                      },
                    }))
                  : state.chats
                      .filter(
                        (c) =>
                          c.id !== chat.id && c.title.toLowerCase().includes(value.toLowerCase()),
                      )
                      .map((t) => ({
                        id: t.id,
                        label: t.title,
                        icon: <MessageSquare size={16} />,
                        onSelect: () =>
                          void mutate(async () => {
                            await submitMessage({ chat: t.id, id: crypto.randomUUID(), body })
                            toast('Forwarded to ' + t.title)
                          }),
                      }))
              }
            />
          ) : (
            <form
              className="rk-stack"
              onSubmit={(e) => {
                e.preventDefault()
                void mutate(async () => {
                  if (dialog === 'branch') return fork('branch')
                  if (dialog === 'remember') {
                    await post('memories', { rink: rink.id, source: m.id, body: value })
                    toast('Saved to ' + displayName + '’s memory')
                  } else await revise()
                })
              }}
            >
              {dialog !== 'retry' && (
                <label className="rk-field">
                  {dialog === 'branch'
                    ? 'Conversation name'
                    : dialog === 'remember'
                      ? 'What should ' + displayName + ' remember?'
                      : 'Message'}
                  <textarea
                    rows={dialog === 'branch' ? 1 : 5}
                    value={value}
                    onChange={(e) => set(e.target.value)}
                    required
                  />
                </label>
              )}
              {(dialog === 'edit' || dialog === 'retry') && (
                <p className="rk-muted">
                  The original stays in this chat. Actions already taken still stand. The new
                  request will run in a separate conversation.
                </p>
              )}
              <footer>
                <Button type="submit" disabled={busy || (dialog !== 'retry' && !value.trim())}>
                  {dialog === 'remember'
                    ? 'Save'
                    : dialog === 'branch'
                      ? 'Branch'
                      : 'Send in new branch'}
                </Button>
              </footer>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
        </Dialog>
      )}
    </article>
  )
}
