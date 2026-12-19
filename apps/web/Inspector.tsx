import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { ArrowUpRight, Maximize2, Minimize2, Pin, Bookmark, X } from 'lucide-react'
import { IconButton } from '@ghoul/ui'
import { useApp, type View } from './client.ts'
import { Mark } from './Mark.tsx'
import { computerSuffix } from './computers/name.ts'
import { views } from './navigation.tsx'
import { type UseAppearanceResult } from './appearance/index.tsx'
import { Connections } from './accounts/index.tsx'
import { Activity, Needs } from './activity/index.tsx'
import { SearchField } from './SearchField.tsx'
import { SettingsPage, settingsSections } from './settings/index.tsx'

import { Library } from './library/index.tsx'
import { RinkInspector } from './RinkInspector.tsx'
import { profileRoute } from './profile/index.tsx'
const Computers = lazy(async () => ({ default: (await import('./computers/index.tsx')).Computers }))
export type Panel = {
  view: View
  id?: string
  stamp: number
  setupDecision?: string
  reading?: boolean
}
const profileTabs = new Set<View>(['rink', 'mind', 'setup', 'memory', 'routines', 'context'])
/**
 * What a panel shows, for keying it. Settings sections and one Slug's profile tabs
 * stay mounted so their navigation glides and only the content changes. Any other
 * opening is a new view.
 */
export const surface = ({ view, id, stamp }: Panel) =>
  settingsSections.includes(view)
    ? 'settings'
    : profileTabs.has(view)
      ? 'rink:' + (view === 'rink' ? (id ?? '').split('/')[0] : id)
      : stamp
export const panelLink = (panel: Panel, chat: string) =>
  location.origin +
  '/?' +
  new URLSearchParams({ panel: panel.view, detail: panel.id ?? '' }) +
  '#' +
  encodeURIComponent(chat)
function Saved() {
  const { state, goChat } = useApp()
  const [query, set] = useState('')
  const messages = state.messages
    .filter((m) => (m.pinned || m.bookmarked) && m.body.toLowerCase().includes(query.toLowerCase()))
    .reverse()
  return (
    <div className="rk-stack">
      <SearchField label="Search saved messages" value={query} onChange={set} />
      <div className="rk-stack">
        {messages.map((m) => (
          <button
            key={m.id}
            type="button"
            className="rk-saved"
            onClick={() => goChat(m.chat, m.id)}
          >
            {m.pinned ? <Pin size={15} /> : <Bookmark size={15} />}
            <strong>{state.chats.find((c) => c.id === m.chat)?.title}</strong>
            <span>{m.body || 'Attachment'}</span>
          </button>
        ))}
        {!messages.length && (
          <p className="rk-muted">
            {query
              ? 'No matching messages.'
              : 'Pin or bookmark a message from its menu to find it here.'}
          </p>
        )}
      </div>
    </div>
  )
}

export function Inspector({
  status,
  panel,
  onReady,
  expanded,
  toggle,
  appearance,
  detached,
  full,
  nav,
}: {
  status?: ReactNode
  panel: Panel
  onReady?: (id: string) => void
  expanded: boolean
  toggle: () => void
  appearance: UseAppearanceResult
  detached: boolean
  /** Shown as the whole workspace beside the sidebar rather than beside the chat. */
  full?: boolean
  /** A control for showing the sidebar, when it is hidden. */
  nav?: ReactNode
}) {
  const { active, close, rink, state } = useApp()
  const { view, id } = panel
  const [title] = views[view]
  const [computer, selectComputer] = useState(id)
  const selected = view === 'computers' && state.computers.find((c) => c.id === computer)
  const owner = selected && state.rinks.find((r) => r.id === selected.owner)
  const suffix = selected ? computerSuffix(selected, state) : ''
  const pending =
    panel.setupDecision && state.decisions.find((d) => d.id === panel.setupDecision && !d.resolved)
  const requesting = pending && state.runs.find((r) => r.id === pending.run)?.rink
  const ready =
    selected &&
    requesting &&
    selected.state === 'running' &&
    !selected.control &&
    (selected.owner === requesting || selected.members.includes(requesting))
      ? selected.id
      : undefined
  useEffect(() => {
    if (ready) onReady?.(ready)
  }, [ready])
  const [file, selectFile] = useState(id)
  if (profileTabs.has(view)) {
    const [owner, area, run] = view === 'rink' ? (id ?? '').split('/') : [id, view]
    const { tab, detail } = profileRoute(area, run)
    return (
      <Suspense fallback={<p className="rk-muted">Opening {title}…</p>}>
        <RinkInspector
          rink={owner || rink.id}
          tab={tab}
          run={detail}
          expanded={expanded}
          toggle={toggle}
          detached={detached}
          full={full}
          nav={nav}
          status={status}
        />
      </Suspense>
    )
  }
  if (settingsSections.includes(view)) return <SettingsPage view={view} appearance={appearance} />
  const flush = view === 'computers' || view === 'library'
  return (
    <aside className="rk-inspector" aria-label={title}>
      <div className="rk-bar">
        {nav}
        {owner && <Mark rink={owner} size={19} decorative />}
        {selected ? (
          <strong className="rk-computer-title" title={selected.name + suffix}>
            <span>{selected.name}</span>
            {suffix}
          </strong>
        ) : (
          <strong>{view === 'computers' ? 'Computer' : title}</strong>
        )}
        <div className="rk-spacer" />
        {!detached && (
          <>
            <IconButton
              variant="quiet"
              size="small"
              title="Open in new window"
              label="Open in new window"
              onClick={() =>
                window.open(
                  panelLink(
                    view === 'computers'
                      ? { ...panel, id: computer ?? id }
                      : view === 'library'
                        ? { ...panel, id: file }
                        : panel,
                    active.id,
                  ),
                  '_blank',
                  'popup,noopener,width=840,height=760',
                )
              }
            >
              <ArrowUpRight size={16} />
            </IconButton>
            {!full && (
              <IconButton
                variant="quiet"
                size="small"
                label={expanded ? 'Restore panel' : 'Expand panel'}
                title={expanded ? 'Restore panel' : 'Expand panel'}
                onClick={toggle}
              >
                {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </IconButton>
            )}
            <IconButton
              variant="quiet"
              size="small"
              label="Close panel"
              title="Close panel"
              onClick={close}
            >
              <X size={16} />
            </IconButton>
          </>
        )}
      </div>
      {status}
      <div className="rk-inspector-body" data-flush={flush || undefined} key={panel.stamp}>
        <Suspense fallback={<p className="rk-muted">Opening {title}…</p>}>
          {view === 'library' && <Library id={id} onSelect={selectFile} />}
          {view === 'computers' && <Computers id={id} onSelect={selectComputer} />}
          {view === 'activity' && <Activity id={id} />}
          {view === 'needs' && <Needs />}
          {view === 'connections' && <Connections initialApp={id} />}
          {view === 'bookmarks' && <Saved />}
        </Suspense>
      </div>
    </aside>
  )
}
