import { useState, useLayoutEffect, useRef, type ReactNode } from 'react'
import { IconButton } from '@ghoul/ui'
import { ArrowUpRight, Maximize2, Minimize2, X } from 'lucide-react'
import { useApp } from './client.ts'
import { Library } from './library/index.tsx'
import { Mark } from './Mark.tsx'
import { moveInStrip, reveal } from './strip.ts'
import { ActivityOverview } from './profile/ActivityOverview.tsx'
import { homeTab, Profile, type ProfileView } from './profile/index.tsx'
import { rememberProfile } from './profile/navigation.ts'
import { rinkName } from './profile/types.ts'
import './rink-inspector.css'

const tabs = {
  activity: 'Activity',
  library: 'Library',
  skills: 'Skills',
  settings: 'Settings',
} as const

export type RinkInspectorProps = {
  rink: string
  tab: 'activity' | 'library' | ProfileView
  run?: string
  expanded: boolean
  toggle: () => void
  detached: boolean
  /** Shown as the whole workspace beside the sidebar, so it has no smaller size. */
  full?: boolean
  /** A control for showing the sidebar, when it is hidden. */
  nav?: ReactNode
  status?: ReactNode
}

export function RinkInspector({
  rink: id,
  tab,
  run,
  expanded,
  toggle,
  detached,
  full,
  nav,
  status,
}: RinkInspectorProps) {
  const app = useApp()
  const rink = app.state.rinks.find((r) => r.id === id)
  const current = tab === 'activity' || tab === 'library' ? tab : homeTab(tab, run)
  const tabsRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const strip = tabsRef.current
    if (!strip) return
    const show = () =>
      reveal(
        strip,
        strip.querySelector('button:focus') ?? strip.querySelector('[aria-pressed=true]'),
      )
    show()
    const observer = new ResizeObserver(show)
    observer.observe(strip)
    for (const item of strip.children) observer.observe(item)
    return () => observer.disconnect()
  }, [current, rink?.id])
  // The panel stays open across tabs, so a new route resets the chosen file.
  const [file, selectFile] = useState(run)
  const routeKey = JSON.stringify([app.state.device, id, tab, run])
  const [route, setRoute] = useState(routeKey)
  if (route !== routeKey) {
    setRoute(routeKey)
    selectFile(run)
  }
  const selected = tab === 'library' ? file : run
  const detail = id + '/' + tab + (selected ? '/' + selected : '')

  useLayoutEffect(() => {
    if (rink) rememberProfile(app.state.device, id, detail)
  }, [app.state.device, id, detail, rink])

  return (
    <aside
      className="rk-inspector rk-rink"
      aria-label={rink ? rinkName(rink, app.state.rinks) + ' profile' : 'Slug profile'}
      data-expanded={expanded || detached || undefined}
      data-detached={detached || undefined}
    >
      <header className="rk-rink-header">
        <div className="rk-rink-identity">
          {nav}
          {rink && (
            <>
              <Mark rink={rink} size={52} decorative />
              <strong title={rinkName(rink, app.state.rinks)}>
                {rinkName(rink, app.state.rinks)}
              </strong>
            </>
          )}
        </div>
        {!detached && (
          <div className="rk-rink-actions">
            {rink && expanded && (
              <IconButton
                label="Open in new window"
                title="Open in new window"
                size="small"
                variant="quiet"
                onClick={() =>
                  window.open(
                    '/?panel=rink&detail=' + encodeURIComponent(detail) + '#' + app.active.id,
                    '_blank',
                    'popup,noopener,width=840,height=760',
                  )
                }
              >
                <ArrowUpRight size={16} />
              </IconButton>
            )}
            {rink && !full && (
              <IconButton
                label={expanded ? 'Restore panel' : 'Expand panel'}
                title={expanded ? 'Restore panel' : 'Expand panel'}
                size="small"
                variant="quiet"
                onClick={toggle}
              >
                {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </IconButton>
            )}
            <IconButton
              label="Close panel"
              title="Close panel"
              size="small"
              variant="quiet"
              onClick={app.close}
            >
              <X size={16} />
            </IconButton>
          </div>
        )}
        {rink && (
          <nav
            ref={tabsRef}
            data-glide
            aria-label={rinkName(rink, app.state.rinks) + ' profile tabs'}
            onFocus={(e) => reveal(e.currentTarget, e.target)}
            onKeyDown={moveInStrip}
          >
            {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={key === current}
                onClick={(event) => {
                  // Opening a route replaces the tab's content inside the same panel.
                  const tabButton = event.currentTarget
                  const panel = tabButton.closest('.rk-detail')
                  app.open('rink', id + '/' + key)
                  if (event.detail === 0) {
                    requestAnimationFrame(() => {
                      // A fast keyboard user may already be inside the new section.
                      if (
                        document.activeElement !== document.body &&
                        document.activeElement !== tabButton
                      )
                        return
                      panel
                        ?.querySelector<HTMLButtonElement>(
                          '.rk-rink-header nav [aria-pressed=true]',
                        )
                        ?.focus({ preventScroll: true })
                    })
                  }
                }}
              >
                {tabs[key]}
              </button>
            ))}
          </nav>
        )}
      </header>
      {status}
      {!rink ? (
        <p className="rk-rink-notice" role="status">
          This Slug is unavailable.
        </p>
      ) : tab === 'activity' ? (
        <ActivityOverview key={id + '/' + (run ?? '')} rink={rink} selected={run} />
      ) : tab === 'library' ? (
        <Library key={routeKey} rink={id} id={run} onSelect={selectFile} />
      ) : (
        <Profile key={routeKey} view={tab} id={id} detail={run} />
      )}
    </aside>
  )
}
