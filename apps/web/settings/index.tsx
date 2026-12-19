import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from 'react'
import { ActionMenu, IconButton, Popover, SearchList, type SearchListItem } from '@ghoul/ui'
import {
  ArrowUpRight,
  Boxes,
  ChevronDown,
  Building2,
  ChartNoAxesCombined,
  ChevronRight,
  DatabaseBackup,
  History,
  MessageSquare,
  Palette,
  Settings2,
  ShieldCheck,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useApp, type View } from '../client.ts'
import { readLocal, writeLocal } from '../instance.ts'
import { startupScreens, views } from '../navigation.tsx'
import { Disclosure } from '../ghoul/index.ts'
import { usePlace } from '../workspaces/place.tsx'
import { Workspaces } from '../workspaces/index.tsx'
import { Appearance, type UseAppearanceResult } from '../appearance/index.tsx'
import { Devices } from '../accounts/index.tsx'
import { DesktopAlerts } from '../activity/DesktopAlerts.tsx'
import { rinkName } from '../profile/types.ts'
import { Mark } from '../Mark.tsx'
import { Providers } from './Providers.tsx'
import { SettingGroup, SettingRow } from './Rows.tsx'
import { PickerButton } from './SearchPicker.tsx'
import './settings.css'

const Diagnostics = lazy(async () => ({
  default: (await import('../diagnostics/index.tsx')).Diagnostics,
}))
const Backups = lazy(async () => ({ default: (await import('../backups/index.tsx')).Backups }))

type Section = {
  view: View
  label: string
  icon: LucideIcon
  /** Workspace members can use it. The rest manage the Instance itself. */
  member?: boolean
  /** Rarely needed, so it waits at the bottom of the list. */
  advanced?: boolean
}

const sections: Section[] = [
  { view: 'settings', label: 'General', icon: Settings2, member: true },
  { view: 'appearance', label: 'Appearance', icon: Palette, member: true },
  { view: 'models', label: 'Providers & Models', icon: Boxes },
  { view: 'devices', label: 'Devices & Account', icon: ShieldCheck, member: true },
  { view: 'workspaces', label: 'Workspaces', icon: Building2, member: true, advanced: true },
  { view: 'backups', label: 'Backups', icon: DatabaseBackup, advanced: true },
  { view: 'diagnostics', label: 'Diagnostics', icon: ChartNoAxesCombined, advanced: true },
]

// Keep navigation local to this window, including when the panel is unmounted.
const preferences = new Map<string, View>()
const offsets = new Map<string, number>()

/** Views this page shows. Connections keeps its own page. */
export const settingsSections: View[] = sections.map((s) => s.view)

/**
 * Full Settings: section navigation beside the selected section. Switching
 * sections stays inside this page so drafts and scroll positions in the
 * surrounding app are untouched.
 */
export function SettingsPage({
  view,
  appearance,
}: {
  view: View
  appearance: UseAppearanceResult
}) {
  const { close, state } = useApp()
  const { instanceOwner, current: workspace, person } = usePlace()
  const scope = JSON.stringify([state.device, person, workspace.id])
  const available = sections.filter((s) => instanceOwner || s.member)
  const initial = view === 'settings' ? (preferences.get(scope) ?? view) : view
  const [current, setCurrent] = useState<View>(initial)
  useLayoutEffect(() => setCurrent(initial), [scope, view])
  const section = available.find((s) => s.view === current) ?? available[0]
  const heading = useId()
  const scroller = useRef<HTMLDivElement>(null)
  const position = scope + section.view
  useLayoutEffect(() => {
    const box = scroller.current!
    box.scrollTop = offsets.get(position) ?? 0
  }, [position])
  const [more, setMore] = useState(!!section.advanced)
  // A link straight to one of these sections shows where it lives.
  useEffect(() => {
    if (section.advanced) setMore(true)
  }, [section])
  // Keep the active section visible in short windows.
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    nav.current
      ?.querySelector('[aria-current]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [section, more])
  const item = ({ view: id, label, icon: Icon }: Section) => (
    <li key={id}>
      <button
        type="button"
        aria-current={id === section.view ? 'page' : undefined}
        onClick={() => choose(id)}
      >
        <Icon size={15} aria-hidden />
        <span>{label}</span>
      </button>
    </li>
  )
  function choose(next: View) {
    preferences.set(scope, next)
    setCurrent(next)
  }
  return (
    <div className="rk-settings-page" aria-label="Settings" role="region">
      <div className="rk-settings-frame">
        <nav ref={nav} className="rk-settings-nav" aria-label="Settings sections" data-glide>
          <h2>Settings</h2>
          <ul>
            {available.filter((s) => !s.advanced).map(item)}
            <li>
              <button
                type="button"
                aria-expanded={more}
                aria-controls={heading + '-advanced'}
                onClick={() => setMore(!more)}
              >
                <ChevronRight size={15} aria-hidden className="rk-disclosure" />
                <span>Advanced</span>
              </button>
            </li>
          </ul>
          <ul id={heading + '-advanced'} hidden={!more}>
            {available.filter((s) => s.advanced).map(item)}
          </ul>
        </nav>
        <section className="rk-settings-pane" aria-label={section.label}>
          <header className="rk-settings-head">
            <div className="rk-settings-mobile">
              <ActionMenu
                label={'Settings sections, ' + section.label}
                variant="quiet"
                size="small"
                iconOnly={false}
                trigger={
                  <>
                    {section.label}
                    <ChevronDown size={14} aria-hidden />
                  </>
                }
                items={available.map(({ view: id, label, icon: Icon }) => ({
                  label,
                  icon: <Icon size={15} />,
                  selected: id === section.view,
                  onSelect: () => choose(id),
                }))}
              />
            </div>
            <h2>{section.label}</h2>
            <IconButton
              label="Close settings"
              title="Close"
              variant="quiet"
              size="small"
              onClick={close}
            >
              <X size={16} />
            </IconButton>
          </header>
          <div
            className="rk-settings-scroll"
            ref={scroller}
            onScroll={(e) => offsets.set(position, e.currentTarget.scrollTop)}
          >
            <div className="rk-settings-content" key={section.view} data-section={section.view}>
              <Suspense fallback={<p className="rk-muted">Opening {section.label}…</p>}>
                {section.view === 'settings' && <General />}
                {section.view === 'appearance' && (
                  <Appearance
                    resolved={appearance.resolved}
                    value={appearance.theme}
                    onChange={appearance.setTheme}
                  />
                )}
                {section.view === 'models' && <Providers />}
                {section.view === 'devices' && <Devices />}
                {section.view === 'workspaces' && <Workspaces />}
                {section.view === 'backups' && <Backups />}
                {section.view === 'diagnostics' && <Diagnostics />}
              </Suspense>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}

function General() {
  const { state, open } = useApp()
  const { current } = usePlace()
  const desktop = !!window.rinkieDesktop?.alerts
  return (
    <>
      {desktop && (
        <SettingGroup title="Notifications">
          <div className="rk-setting-embed">
            <DesktopAlerts />
          </div>
        </SettingGroup>
      )}
      <SettingGroup title="On this device">
        <Startup />
      </SettingGroup>
      <SettingGroup title="Rinks" description="Manage names, models, permissions and instructions.">
        {state.rinks.map((r) => (
          <button
            key={r.id}
            type="button"
            className="rk-setting rk-setting-link"
            onClick={() => open('rink', r.id + '/settings')}
          >
            <Mark size={18} rink={r} decorative />
            <span className="rk-setting-text">
              <strong>{rinkName(r, state.rinks)}</strong>
            </span>
            <ChevronRight size={14} aria-hidden />
          </button>
        ))}
      </SettingGroup>
      <SettingGroup title="Workspace">
        <SettingRow title={current.name}>
          {window.rinkieDesktop && (
            <button
              type="button"
              className="rk-setting-command"
              onClick={() => window.rinkieDesktop?.switchInstance()}
            >
              <ArrowUpRight size={14} aria-hidden /> Switch server
            </button>
          )}
        </SettingRow>
        <Disclosure summary="Advanced connection details">
          <SettingRow title="Server address" description={location.host} />
        </Disclosure>
      </SettingGroup>
    </>
  )
}

function Startup() {
  const { state } = useApp()
  const key = 'rk:' + state.device + ':startup'
  const [choice, set] = useState(() => readLocal<string>(key, ''))
  const [failed, fail] = useState(false)
  const [query, setQuery] = useState('')
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) {
        set(readLocal<string>(key, ''))
        fail(false)
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])
  const names = new Map(state.rinks.map((r) => [r.id, rinkName(r, state.rinks)]))
  const options: { id: string; label: string; icon: ReactElement; detail?: string }[] = [
    { id: '', label: 'Last active conversation or screen', icon: <History size={16} /> },
    ...startupScreens.map((id) => {
      const [label, Icon] = views[id]
      return { id, label, icon: <Icon size={16} />, detail: 'Screen' }
    }),
    ...state.chats.map((chat) => {
      const members = chat.members.map((id) => names.get(id)).join(', ')
      return {
        id: 'chat:' + chat.id,
        label: chat.title,
        icon: chat.members.length > 1 ? <UsersRound size={16} /> : <MessageSquare size={16} />,
        detail: members === chat.title ? undefined : members,
      }
    }),
  ]
  const current = options.find((option) => option.id === choice)
  const needle = query.trim().toLowerCase()
  return (
    <SettingRow title="On startup">
      <Popover
        label="On startup"
        align="end"
        trigger={(props) => (
          <PickerButton
            popover={props}
            label={'On startup, ' + (current?.label ?? 'Unavailable · Using last active')}
          >
            {current?.label ?? 'Unavailable · Using last active'}
          </PickerButton>
        )}
      >
        {(close) => (
          <SearchList
            label="Startup destination"
            placeholder="Find a screen or conversation"
            query={query}
            onQuery={setQuery}
            empty="No matching screens or conversations."
            items={options
              .filter((o) => (o.label + ' ' + (o.detail ?? '')).toLowerCase().includes(needle))
              .map((option): SearchListItem => ({
                ...option,
                selected: option.id === choice,
                onSelect: () => {
                  const saved = writeLocal(key, option.id)
                  fail(!saved)
                  if (saved) set(option.id)
                  setQuery('')
                  close()
                },
              }))}
          />
        )}
      </Popover>
      {failed && (
        <span role="alert" className="rk-setting-error">
          Couldn’t save the startup destination on this device.
        </span>
      )}
    </SettingRow>
  )
}
