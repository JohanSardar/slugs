import { rinkName } from './profile/types.ts'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUpLeft,
  ChevronDown,
  GitBranch,
  LockKeyhole,
  Ghost,
  MessageSquare,
  MessagesSquare,
  Plus,
  UsersRound,
  X,
} from 'lucide-react'
import { ActionMenu, Button, Dialog, IconButton, SearchList, type ActionMenuItem } from '@ghoul/ui'
import type { Chat, Message, Part } from '../../packages/contracts/index.ts'
import { useApp } from './client.ts'
import { canLinkQuote } from '../../packages/contracts/quotes.ts'
import type { Token } from './editor.ts'

export type Placement = 'tab' | 'side' | 'split'
export function PickConversation({
  placement,
  first,
  create,
  select,
  close,
}: {
  placement: Placement
  first: string
  create(): void
  select(id: string): void
  close(): void
}) {
  const { state } = useApp()
  const [query, setQuery] = useState('')
  const title = { tab: 'Open in a new tab', side: 'Open to the side', split: 'Split view' }[
    placement
  ]
  const chats = state.chats
    .filter((c) => c.id !== first)
    .map((c) => ({
      id: c.id,
      label: c.title,
      detail: c.members
        .map((id) => state.rinks.find((r) => r.id === id))
        .map((r) => r && rinkName(r, state.rinks))
        .join(', '),
      icon: <MessageSquare size={15} />,
      onSelect: () => select(c.id),
    }))
    .filter((row) =>
      (row.label + ' ' + row.detail).toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    )
  return (
    <Dialog open title={title} onClose={close}>
      <SearchList
        label="Find a conversation"
        placeholder="Find a conversation"
        query={query}
        onQuery={setQuery}
        items={[
          ...chats,
          { id: 'new', label: 'New conversation', icon: <Plus size={16} />, onSelect: create },
        ]}
      />
    </Dialog>
  )
}
export function TopicIcon({ chat, home }: { chat: Chat; home?: boolean }) {
  const Icon = chat.temporary
    ? Ghost
    : chat.kind === 'isolated'
      ? LockKeyhole
      : home
        ? MessagesSquare
        : chat.kind === 'thread'
          ? GitBranch
          : chat.members.length > 1
            ? UsersRound
            : MessageSquare
  return <Icon size={15} />
}

export function TopicTabs({
  tabs,
  current,
  home,
  select,
  closeTab,
  add,
  exit,
  options,
  children,
}: {
  tabs: Chat[]
  current: string
  home: string
  select(id: string): void
  closeTab(id: string): void
  add(): void
  exit(): void
  /** Gathers the overflow list, New tab, these actions and Close tab into one menu. */
  options?: ActionMenuItem[]
  children?: React.ReactNode
}) {
  const list = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)
  const refocus = useRef(false)
  function remove(id: string) {
    refocus.current = true
    closeTab(id)
  }
  useLayoutEffect(() => {
    const el = list.current!
    const strip = el.parentElement!
    const active = el.querySelector<HTMLElement>('[data-current]')
    const reveal = () => {
      if (!strip.clientWidth || !active) return
      const gap = parseFloat(getComputedStyle(el).columnGap)
      const width = parseFloat(getComputedStyle(active).minWidth)
      const fit = (space: number) => Math.max(1, Math.floor((space + gap) / (width + gap)))
      // Fit whole tabs. Measure without the overflow menu so it can disappear again on resize.
      const crowded = tabs.length > fit(options ? el.clientWidth : strip.clientWidth)
      setOverflow(crowded)
      if (crowded) {
        const count = fit(el.clientWidth)
        el.style.setProperty('--tab-flex', `0 0 ${(el.clientWidth + gap) / count - gap}px`)
      } else el.style.removeProperty('--tab-flex')
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    reveal()
    if (refocus.current)
      active?.querySelector<HTMLButtonElement>('[role=tab]')?.focus({ preventScroll: true })
    refocus.current = false
    const resize = new ResizeObserver(reveal)
    resize.observe(strip)
    resize.observe(el)
    for (const tab of el.children) resize.observe(tab)
    return () => resize.disconnect()
  }, [current, tabs.length])
  return (
    <div className="rk-topic-bar">
      <div className="rk-tab-strip">
        <div role="tablist" className="rk-tabs" aria-label="Open conversations" ref={list}>
          {tabs.map((c, i) => {
            const selected = c.id === current
            return (
              <div
                key={c.id}
                className="rk-tab"
                data-current={selected || undefined}
                role="presentation"
              >
                <button
                  role="tab"
                  aria-selected={selected}
                  type="button"
                  title={c.title}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => select(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Delete') {
                      e.preventDefault()
                      remove(c.id)
                      return
                    }
                    const to =
                      e.key === 'ArrowLeft'
                        ? i - 1
                        : e.key === 'ArrowRight'
                          ? i + 1
                          : e.key === 'Home'
                            ? 0
                            : e.key === 'End'
                              ? tabs.length - 1
                              : null
                    if (to === null) return
                    e.preventDefault()
                    const index = (to + tabs.length) % tabs.length
                    select(tabs[index].id)
                    list.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[index]?.focus()
                  }}
                >
                  <TopicIcon chat={c} home={c.id === home} />
                  <span>{c.title}</span>
                </button>
                <button
                  type="button"
                  tabIndex={selected ? 0 : -1}
                  aria-label={'Close ' + c.title + ' tab'}
                  onClick={() => remove(c.id)}
                >
                  <X size={12} />
                </button>
              </div>
            )
          })}
        </div>
        {(overflow || options) && (
          <ActionMenu
            size="small"
            label={options ? 'Conversation options' : 'Show all open tabs'}
            trigger={<ChevronDown size={15} />}
            items={[
              ...tabs.map((c) => ({
                label: c.title,
                selected: c.id === current,
                icon: <TopicIcon chat={c} home={c.id === home} />,
                onSelect: () => select(c.id),
              })),
              ...(options
                ? [
                    { label: 'New tab', icon: <Plus />, onSelect: add, separator: true },
                    ...options,
                    ...(tabs.length > 1
                      ? [
                          {
                            label: 'Close ' + tabs.find((c) => c.id === current)?.title,
                            icon: <X />,
                            onSelect: () => remove(current),
                            separator: true,
                          },
                        ]
                      : []),
                  ]
                : []),
            ]}
          />
        )}
      </div>
      {!options && (
        <IconButton variant="quiet" size="small" label="New tab" title="New tab" onClick={add}>
          <Plus size={15} />
        </IconButton>
      )}
      <div className="rk-spacer" />
      {children}
      <IconButton
        variant="quiet"
        size="small"
        label="Close parallel view"
        title="Close parallel view"
        onClick={exit}
      >
        <X size={15} />
      </IconButton>
    </div>
  )
}

/** Text visible in the answer. Quoting a card never carries its Library grants or file IDs. */
function excerpt(p: Part): string {
  switch (p.type) {
    case 'quote':
      return p.text
    case 'mention':
      return '@' + p.label
    case 'file':
      return p.label ?? ''
    case 'compare':
      return [p.title, p.columns.join(' · '), ...p.rows.map((row) => row.join(' · '))].join('\n')
    case 'chart':
      return [
        p.title,
        ...p.values.map((v) => [v.label, v.value, p.unit].filter((v) => v != null).join(' ')),
      ].join('\n')
    case 'estimate':
      return [
        p.title,
        p.currency,
        p.quantity && [p.quantity.value ?? 1, p.quantity.other].join(' '),
        [p.count, p.rate].join(' · '),
        ...p.items.map((item) => [item.name, item.count, item.rate].join(' · ')),
        p.note,
      ]
        .filter(Boolean)
        .join('\n')
    case 'choice':
      return [p.title, ...p.options].join('\n')
    case 'explore':
    case 'story': {
      const stops = p.type === 'story' ? (p.stops ?? []) : p.items
      return [
        p.title,
        ...(p.type === 'story' ? [p.subtitle, p.body] : []),
        ...stops.map((item) =>
          [item.name, item.when, item.detail, item.url].filter(Boolean).join(' · '),
        ),
      ]
        .filter(Boolean)
        .join('\n')
    }
    default:
      return ''
  }
}

export type CiteDestination = { home: Chat; insert(token: Token | string): void }
export function CiteTopic({ to, message }: { to: CiteDestination; message: Message }) {
  const { state, active } = useApp()
  const [review, show] = useState(false)
  const text = [message.body, ...message.parts.map(excerpt)].filter(Boolean).join('\n\n')
  if (!text) return null
  const recipients = to.home.members
    .map((id) => state.rinks.find((r) => r.id === id))
    .map((r) => r && rinkName(r, state.rinks))
    .join(', ')
  return (
    <div className="rk-cite-topic">
      <button
        type="button"
        title={'Add to the draft in ' + to.home.title}
        onClick={() => {
          if (canLinkQuote(active, to.home))
            to.insert({
              type: 'quote',
              label: active.title,
              text,
              message: message.id,
              icon: 'quote',
            })
          else show(true)
        }}
      >
        <ArrowUpLeft size={15} />
        Cite in main chat
      </button>
      {review && (
        <Dialog title={'Copy text to ' + to.home.title + '?'} open onClose={() => show(false)}>
          <div className="rk-stack">
            <p>
              This copies the excerpt into your draft for {recipients}. Files and links back to the
              original conversation stay here.
            </p>
            <blockquote className="rk-quote-review">{text}</blockquote>
            <div className="rk-inline">
              <div className="rk-spacer" />
              <Button variant="quiet" onClick={() => show(false)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  show(false)
                  to.insert(text)
                }}
              >
                Add text to draft
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}
