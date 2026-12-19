import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  ActionMenu,
  Button,
  fitWorkspace,
  IconButton,
  PaneDivider,
  useWorkspaceLayout,
} from '@ghoul/ui'
import { ArrowUpLeft, ChevronDown, PanelLeft, PanelRight } from 'lucide-react'
import type { Chat, InstanceState, Ref } from '../../packages/contracts/index.ts'
import { SceneContext, Surface } from './appearance/Surface.tsx'
import { useAppearance, type UseAppearanceResult } from './appearance/index.tsx'
import { type Instance, useInstance, useLocal, readLocal, writeLocal, running } from './instance.ts'
import { WorkspaceContext, describe, post, type View, type Workspace } from './client.ts'
import { type ComposerPort, fileInfo, draftKey, recoverSends, type Token } from './editor.ts'
import {
  CommandBar,
  NewDialog,
  Rename,
  Sidebar,
  views,
  profileViews,
  startupScreens,
  Toast,
} from './navigation.tsx'
import { Inspector, surface, type Panel } from './Inspector.tsx'
import { AnswerDrafts } from './activity/shared.tsx'
import { DesktopNoticeRoute } from './activity/DesktopAlerts.tsx'
import { RecordingSession } from './computers/Recording.tsx'
import { ChatPane } from './Chat.tsx'
import { RunView } from './Runs.tsx'
import { Mark } from './Mark.tsx'
import { CreateRink, Pair, Welcome } from './Setup.tsx'
import { chatLink } from './Message.tsx'
import { FloatingScreen } from './computers/Floating.tsx'
import {
  currentWorkspace,
  inWorkspace,
  PlaceContext,
  useSavedWorkspace,
  type PeopleState,
  type Place,
} from './workspaces/place.tsx'
import { EmptyWorkspace } from './workspaces/index.tsx'
import { settingsSections } from './settings/index.tsx'
import { glide } from './motion.ts'
import { profileDetail } from './profile/navigation.ts'
import { rinkName } from './profile/types.ts'
import './app.css'
import './motion.css'

const compactWidth = 64
const defaultWidth = 248
/** Screens that take the whole workspace beside the sidebar instead of sharing it with the chat. */
const fullPages = new Set<View>([
  'activity',
  'library',
  'needs',
  'connections',
  'computers',
  ...settingsSections,
])
type Destination = { chat: string; message: string }
type Props = { instance: Instance; state: InstanceState; appearance: UseAppearanceResult }
const params = new URLSearchParams(location.search)
const detached = params.get('panel') as View | null
const hash = () =>
  location.hash
    .slice(1)
    .split('/')
    .map((v) => {
      try {
        return decodeURIComponent(v)
      } catch {
        return ''
      }
    })
type LastScreen = { chat: string; view?: View; id?: string }

function panelJob(state: InstanceState, panel?: Panel) {
  if (panel?.view !== 'rink') return
  const [owner, section, job] = panel.id?.split('/') ?? []
  if (section === 'activity' && job) return state.runs.find((r) => r.id === job && r.rink === owner)
}

function startup(pref: string, state: InstanceState): LastScreen | undefined {
  if (detached || location.hash) return
  const choice = readLocal<string>(pref + 'startup', '')
  const chat = state.chats.find((c) => 'chat:' + c.id === choice)
  if (chat) return { chat: chat.id }
  const last = readLocal<LastScreen>(pref + 'last', { chat: '' })
  const view = startupScreens.find((v) => v === choice)
  if (view) return { chat: last.chat, view }
  if (last.view && startupScreens.includes(last.view)) return { chat: last.chat, view: last.view }
  if (
    last.view &&
    (last.view === 'rink' || profileViews.includes(last.view)) &&
    typeof last.id === 'string'
  ) {
    const owner = last.id.split('/')[0]
    if (state.rinks.some((r) => r.id === owner)) return last
  }
  return { chat: last.chat }
}

function Room({ instance, state, appearance }: Props) {
  const pref = 'rk:' + state.device + ':'
  const lastMessage = useRef<string>(undefined)
  useLayoutEffect(() => {
    lastMessage.current = recoverSends(state, lastMessage.current)
  }, [state.device, state.messages])
  const [initial] = useState(() => startup(pref, state))
  const [primary, makePrimary] = useLocal(pref + 'chat', state.chats[0].id)
  const [notice, setNotice] = useState<{ message: string; answer?: string }>()
  function toast(message: string, answer?: string) {
    setNotice(message ? { message, answer } : undefined)
  }
  const [jump, locate] = useState<Destination | undefined>(() =>
    hash()[1] ? { chat: hash()[0], message: hash()[1] } : undefined,
  )
  const [panel, setPanel] = useState<Panel | undefined>(() =>
    detached && Object.hasOwn(views, detached)
      ? { view: detached, id: params.get('detail') || undefined, stamp: 0 }
      : undefined,
  )
  const [rename, setRename] = useState<Chat>()
  // Keep the workspace and profile mounted behind a focused desktop. Closing the
  // desktop reveals the exact document, scroll position and draft that opened it.
  const [screen, setScreen] = useState<Panel>()
  const screenFocus = useRef<HTMLElement | null>(null)
  const screenView = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (screen) {
      screenView.current
        ?.querySelector<HTMLButtonElement>('[aria-label="Close panel"]')
        ?.focus({ preventScroll: true })
    } else {
      screenFocus.current?.focus({ preventScroll: true })
      screenFocus.current = null
    }
  }, [screen])
  const [pinned, pinRail] = useLocal(pref + 'rail', true)
  const [overlay, setOverlay] = useState(false)
  const toggleButton = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const [railWidth, setRailWidth] = useLocal(pref + 'railWidth', 0)
  // Earlier builds persisted 398 for the automatic width, including on first launch.
  const [legacyWidth] = useState(() => readLocal<number>(pref + 'inspector', 0))
  const [inspector, setWidth] = useLocal(pref + 'panelWidth', legacyWidth === 398 ? 0 : legacyWidth)
  const [workspaceWidth, setWorkspaceWidth] = useLocal(pref + 'workspaceWidth', 0)
  const [expanded, expand] = useState<boolean>()
  const port = useRef<ComposerPort>(null)
  const stamp = useRef(0)
  const active =
    state.chats.find((c) => c.id === (detached ? hash()[0] || primary : primary)) ?? state.chats[0]
  const destination = useRef({ chat: active.id, port })
  destination.current = { chat: active.id, port }
  const rink = state.rinks.find((r) => r.id === active.members[0])!
  const hostName = rinkName(rink, state.rinks)
  const windowTitle = active.automatic_title ? hostName : active.title
  const { refresh, refreshModels, models, providers } = instance
  const view = panel?.view
  const hubOpen = view === 'rink' && panel?.id?.split('/')[0] === rink.id
  const hubLabel = (hubOpen ? 'Close ' : 'Open ') + rinkName(rink, state.rinks) + ' hub'
  const modal = view === 'search' || view === 'create' || view === 'new' || view === 'group'
  const inspected = !!panel && !modal
  const full = inspected && !detached && fullPages.has(view!)
  const job = panelJob(state, panel)
  // Pick a starting width when opening a job. A completion event should never
  // resize the conversation under someone who's reading or typing.
  const wide = job ? (panel?.reading ?? !running(job)) : !!expanded
  const separate = !!detached && inspected
  const { density, preset, scale } = appearance.theme
  const gap =
    appearance.theme.scene?.joined || preset === 'graphite'
      ? 0
      : { tight: 2, compact: 4, relaxed: 6 }[density]
  const extra = Math.max(0, scale - 14)
  // The sidebar is fitted first and knows nothing of the panel, so opening one
  // never folds it. The chat and the panel share what is left.
  const minRail = 180 + 6 * extra
  const mainMin = 580 + 20 * extra
  const shell = useWorkspaceLayout({
    gap,
    mainMin,
    navigation: { min: minRail, width: railWidth || defaultWidth, pinned: true },
  })
  const compact = !!shell.nav && !pinned
  const nav = shell.nav && {
    ...shell.nav,
    min: compactWidth,
    width: compact ? compactWidth : shell.nav.width,
  }
  const detail = inspected && !full
  const frame = {
    ...shell,
    ...fitWorkspace(shell.main + (compact ? shell.nav!.width - compactWidth : 0), {
      gap,
      mainMin: detail ? 440 + 20 * extra : mainMin,
      detail: detail
        ? {
            min: 320 + 8 * extra,
            width: wide ? workspaceWidth || undefined : inspector || 336,
          }
        : undefined,
    }),
    canDock: shell.canDock,
    nav,
  }
  const single = separate || full || frame.detailOnly
  const drawer = !separate && !frame.canDock && overlay
  const rail = (!!nav && !compact) || drawer
  const startWidth = useRef(railWidth)
  function resizeRail(width: number) {
    if (width < minRail) {
      if (pinned) {
        setRailWidth(startWidth.current)
        pinRail(false)
      }
    } else {
      pinRail(true)
      setRailWidth(width)
    }
  }
  function showRail(show: boolean) {
    if (separate) return
    if (frame.canDock) pinRail(show)
    else setOverlay(show)
  }
  useLayoutEffect(() => {
    if (frame.canDock) setOverlay(false)
    if (!drawer) return
    const previous = document.activeElement
    const nav = sidebar.current!
    nav.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
    return () => {
      if (document.activeElement !== document.body && !nav.contains(document.activeElement)) return
      if (previous instanceof HTMLElement && previous.isConnected && previous.offsetWidth)
        previous.focus({ preventScroll: true })
      else toggleButton.current?.focus({ preventScroll: true })
    }
  }, [drawer, frame.canDock])
  useLayoutEffect(() => {
    if (!frame.measured || separate) return
    const root = frame.ref.current!
    if (single && !drawer) {
      if (
        document.activeElement === document.body ||
        root.querySelector('.rk-main')?.contains(document.activeElement)
      ) {
        root
          .querySelector<HTMLElement>(
            '.rk-detail :is(button[aria-label="Close panel"], button[aria-label="Close settings"])',
          )
          ?.focus({ preventScroll: true })
      }
    } else if (
      !drawer &&
      document.activeElement === document.body &&
      returnFocus.current?.offsetWidth
    ) {
      returnFocus.current.focus({ preventScroll: true })
    }
  }, [single, drawer, frame.measured, inspected])
  // The pill under the current row or tab glides. The sidebar animates only after
  // the window first shows, so opening the app does not slide it in.
  useEffect(() => {
    const shell = frame.ref.current!
    const stop = glide(shell)
    let frameId = requestAnimationFrame(() => {
      frameId = requestAnimationFrame(() => shell.setAttribute('data-ready', ''))
    })
    return () => {
      cancelAnimationFrame(frameId)
      stop()
    }
  }, [frame.ref])
  function close() {
    if (screen) return setScreen(undefined)
    setPanel(undefined)
    expand(undefined)
  }
  function open(view: View, id?: string, setupDecision?: string) {
    const next: Panel = { view, id, setupDecision, stamp: ++stamp.current }
    const work = panelJob(state, next)
    if (work) next.reading = !running(work)
    if (view === 'computers' && detached !== 'computers') {
      if (!screen && document.activeElement instanceof HTMLElement)
        screenFocus.current = document.activeElement
      if (modal) setPanel(undefined)
      setOverlay(false)
      setScreen(next)
      return
    }
    setScreen(undefined)
    // Moving within one Rink's panel keeps the size the person chose.
    if (!panel || surface(panel) !== surface(next)) expand(undefined)
    setPanel(next)
    setOverlay(false)
  }
  const continuing = useRef<Panel>(undefined)
  async function computerReady(target: Panel, id: string) {
    if (!target.setupDecision || continuing.current === target) return
    continuing.current = target
    try {
      await post('decisions/' + encodeURIComponent(target.setupDecision), { setupId: id })
      setScreen((current) => (current === target ? undefined : current))
    } catch (cause) {
      toast(describe(cause))
      continuing.current = undefined
    } finally {
      await refresh()
    }
  }
  function goChat(id: string, message?: string, restoring = false) {
    if (detached) {
      window.open(chatLink(id, message), '_blank', 'noopener')
      return
    }
    makePrimary(id)
    locate(message ? { chat: id, message } : undefined)
    if (!restoring) history.replaceState(null, '', chatLink(id, message))
    if (screen) setPanel(undefined)
    close()
    setOverlay(false)
  }
  function openThread(id: string) {
    goChat(id)
    requestAnimationFrame(() => {
      const current = destination.current
      if (current.chat === id) current.port.current?.focus()
    })
  }
  function attach(ref: Ref, text?: string, source?: { chat: string; name: string; mime: string }) {
    const file = source ?? fileInfo(state, ref)
    if (!file) {
      void refresh()
      toast('The file is still syncing. Open its latest version and attach again.')
      return
    }
    const chat = source?.chat ?? active.id
    const token: Token = {
      type: 'file',
      file: ref.file,
      version: ref.version,
      label: file.name,
      note: text || undefined,
      icon: file.mime.startsWith('image/') ? 'image' : 'file',
    }
    if (separate || chat !== destination.current.chat) {
      // Queue the reference with its label. The receiving window may not have
      // synchronized the file yet, or the conversation may be closed.
      const key = draftKey(state.device, chat) + ':attach:' + crypto.randomUUID()
      if (!writeLocal(key, token))
        toast('Couldn’t add the attachment. Your file is in the Library.')
      else {
        toast(
          'Added to the draft in ' +
            (state.chats.find((c) => c.id === chat)?.title ?? 'the original chat'),
        )
        window.dispatchEvent(new StorageEvent('storage', { key }))
      }
      return
    }
    destination.current.port.current?.add(token)
    if (single) close()
  }
  const target =
    notice?.answer &&
    state.decisions.find((d) => d.id === notice.answer && d.answerSource === 'control')
  const answered =
    target && state.runs.some((r) => r.id === target.run && r.chat === active.id)
      ? target.id
      : undefined
  const status = notice && <Toast notice={notice} inline={!!answered} onClose={() => toast('')} />
  const answerStatus = answered ? { id: answered, content: status } : undefined
  const workspace: Workspace = {
    answerStatus,
    state,
    active,
    rink,
    refresh,
    refreshModels,
    models,
    providers,
    open,
    close,
    goChat,
    toast,
    attach,
  }
  function moved() {
    const [id, message] = hash()
    if (!detached && state.chats.some((c) => c.id === id)) goChat(id, message)
  }
  // A link opened in a new window follows the same pane rules as a live jump.
  useLayoutEffect(() => {
    if (!initial) return moved()
    if (initial.chat !== active.id && state.chats.some((c) => c.id === initial.chat))
      goChat(initial.chat, undefined, true)
    if (initial.view) open(initial.view, initial.id)
  }, [])
  useEffect(() => {
    if (detached || modal) return
    function remember() {
      if (!document.hasFocus()) return
      const id =
        view === 'rink' || (view && profileViews.includes(view))
          ? panel?.id?.split('/').slice(0, 2).join('/')
          : undefined
      writeLocal(pref + 'last', { chat: active.id, view, id })
    }
    remember()
    window.addEventListener('focus', remember)
    return () => window.removeEventListener('focus', remember)
  }, [pref, active.id, view, panel?.id, modal])
  useEffect(() => {
    const keyboard = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      // Escape leaves full screen; it shouldn't also close the panel being viewed.
      if (e.key === 'Escape' && document.fullscreenElement) return
      if (e.key === 'Escape' && document.querySelector('dialog[open],:popover-open')) return
      if (screen) {
        if (e.key === 'Escape') close()
        return
      }
      if (e.key === 'Escape' && drawer) {
        setOverlay(false)
        return
      }
      if (e.key === 'Escape' && panel && !detached) {
        close()
        return
      }
      if (e.key === 'Escape' && notice) {
        toast('')
        return
      }
      if (!(e.metaKey || e.ctrlKey) || document.querySelector('dialog[open],:popover-open')) return
      const k = e.key.toLowerCase()
      if (k === 'k') open('search')
      else if (k === 'b') showRail(!rail)
      else if (k === ',') open('settings')
      else if (k === 'n') open('new')
      else if (k === '/' || k === 'l') port.current?.focus()
      else if (k === '.') {
        if (!port.current?.stop()) return
      } else return
      e.preventDefault()
    }
    window.addEventListener('hashchange', moved)
    window.addEventListener('keydown', keyboard)
    return () => {
      window.removeEventListener('hashchange', moved)
      window.removeEventListener('keydown', keyboard)
    }
  })
  useEffect(() => {
    document.title = windowTitle + ' — Rinkie'
    return () => {
      document.title = 'Rinkie'
    }
  }, [windowTitle])
  const toggleLabel = frame.canDock
    ? rail
      ? 'Collapse sidebar'
      : 'Expand sidebar'
    : rail
      ? 'Hide sidebar'
      : 'Show sidebar'
  const main = state.chats.find((c) => c.kind === 'main' && c.members.includes(rink.id))!
  const empty = !state.messages.some((m) => m.chat === active.id)
  const group = active.kind === 'group' || active.members.length > 1
  const members = active.members.map((id) => state.rinks.find((r) => r.id === id)!).filter(Boolean)
  return (
    <WorkspaceContext.Provider value={workspace}>
      {!detached && <DesktopNoticeRoute online={instance.status === 'online'} />}
      <div
        ref={frame.ref}
        className="rk-shell"
        data-sidebar={nav && !separate ? true : undefined}
        data-compact={compact && !separate ? true : undefined}
        data-screen={!!screen || undefined}
        data-drawer={drawer || undefined}
        data-single={single || undefined}
        data-inspect={inspected || undefined}
        data-full={full || undefined}
        data-separate={separate || undefined}
        style={
          {
            '--pane-gap': gap + 'px',
            '--sidebar-width': (nav?.width ?? (railWidth || 280)) + 'px',
            '--inspect-width': frame.side ? frame.side.width + 'px' : undefined,
          } as CSSProperties
        }
      >
        {!separate && (
          <>
            {drawer && (
              <button
                className="rk-shade"
                tabIndex={-1}
                aria-label="Dismiss sidebar"
                onClick={() => setOverlay(false)}
              />
            )}
            <div
              id="rk-navigation"
              ref={sidebar}
              className="rk-navbox"
              hidden={!nav && !drawer}
              inert={!!screen}
              onPointerDownCapture={(e) => {
                if ((e.target as Element).matches('.rk-divider.left'))
                  startWidth.current = railWidth
              }}
              onKeyDownCapture={(e) => {
                if (!(e.target as Element).matches('.rk-divider.left')) return
                startWidth.current = railWidth
                if (compact && e.key === 'ArrowRight') {
                  e.preventDefault()
                  e.stopPropagation()
                  showRail(true)
                }
              }}
            >
              <Surface region="rail" />
              <Sidebar current={active.id} view={inspected ? view : undefined} rename={setRename} />
              {frame.nav && (
                <PaneDivider
                  label="Sidebar width"
                  className="rk-divider left"
                  side="left"
                  size={frame.nav}
                  onResize={resizeRail}
                  onReset={() => {
                    pinRail(true)
                    setRailWidth(0)
                  }}
                />
              )}
            </div>
          </>
        )}
        {!separate && (
          <main
            className="rk-main"
            hidden={single}
            inert={drawer || !!screen}
            onFocusCapture={(e) => {
              returnFocus.current = e.target
            }}
          >
            <Surface region="chat" />
            <div className="rk-bar rk-top">
              <div className={'rk-top-identity' + (group ? ' rk-group' : '')}>
                {group ? (
                  <ActionMenu
                    label="Group members"
                    iconOnly={false}
                    trigger={
                      <>
                        <span className="rk-top-marks">
                          {members.map((r) => (
                            <Mark key={r.id} rink={r} size={26} decorative />
                          ))}
                        </span>
                        <span className="rk-top-name" title={active.title}>
                          {new Intl.ListFormat(undefined, { style: 'short' }).format(
                            members.map((r) => rinkName(r, state.rinks)),
                          )}
                        </span>
                        <ChevronDown size={13} />
                      </>
                    }
                    items={members.map((r) => ({
                      label: rinkName(r, state.rinks),
                      icon: <Mark rink={r} size={17} decorative />,
                      onSelect: () => open('rink', profileDetail(state.device, r.id)),
                    }))}
                  />
                ) : (
                  <button
                    type="button"
                    className="rk-sender"
                    title={'Open ' + hostName}
                    aria-label={hostName + ' inspector'}
                    onClick={() => open('rink', profileDetail(state.device, rink.id))}
                  >
                    <Mark rink={rink} size={26} decorative />
                    <span className="rk-top-name">{hostName}</span>
                    {active.kind !== 'main' && (
                      <span className="rk-top-topic" title={active.title}>
                        {active.title}
                      </span>
                    )}
                  </button>
                )}
              </div>
              <div className="rk-spacer" />
              {empty && !group && active.id !== main.id && (
                <button
                  type="button"
                  className="rk-main-link"
                  aria-label="Main chat"
                  title="Main chat"
                  onClick={() => goChat(main.id)}
                >
                  <ArrowUpLeft size={16} />
                  <span>Main chat</span>
                </button>
              )}
              <IconButton
                label={hubLabel}
                title={hubLabel}
                variant="quiet"
                aria-expanded={hubOpen}
                data-hub-toggle=""
                onClick={() =>
                  hubOpen ? close() : open('rink', profileDetail(state.device, rink.id))
                }
              >
                <PanelRight size={19} />
              </IconButton>
            </div>
            {!inspected && !answerStatus && status}
            {instance.status === 'offline' && (
              <button className="rk-reconnect" onClick={() => void refresh()}>
                Connection lost. Retry
              </button>
            )}
            <ChatPane
              key={active.id}
              chat={active}
              port={port}
              jump={jump}
              openThread={openThread}
            />
          </main>
        )}
        {inspected && (
          <div className="rk-detail" inert={drawer || !!screen}>
            <Surface region="detail" />
            {!separate && frame.side && (
              <PaneDivider
                label="Panel width"
                className="rk-divider right"
                side="right"
                size={frame.side}
                onResize={wide ? setWorkspaceWidth : setWidth}
                onReset={() => (wide ? setWorkspaceWidth(0) : setWidth(0))}
              />
            )}
            {job ? (
              <RunView
                key={job.id}
                run={job}
                status={!answerStatus && status}
                detached={separate}
                expanded={wide}
                toggle={single ? undefined : () => setPanel({ ...panel, reading: !wide })}
              />
            ) : (
              <Inspector
                status={!answerStatus && status}
                key={surface(panel)}
                panel={panel}
                expanded={wide}
                toggle={() => expand(!wide)}
                appearance={appearance}
                detached={separate}
                full={single && !separate}
              />
            )}
          </div>
        )}
        {/* Electron applies title-bar drag regions in document order. Keep the
            fixed button after every draggable header so its clicks reach React. */}
        {!separate && (
          <IconButton
            ref={toggleButton}
            data-sidebar-toggle=""
            aria-expanded={rail}
            aria-controls="rk-navigation"
            aria-keyshortcuts="Meta+B Control+B"
            label={toggleLabel}
            title={toggleLabel}
            variant="quiet"
            disabled={!!screen}
            onClick={() => showRail(!rail)}
          >
            <PanelLeft size={17} />
          </IconButton>
        )}
        {screen && (
          <div ref={screenView} className="rk-detail rk-desktop-stage">
            <Surface region="detail" />
            <Inspector
              key={screen.stamp}
              panel={screen}
              onReady={screen.setupDecision ? (id) => void computerReady(screen, id) : undefined}
              appearance={appearance}
              status={status}
              full
              expanded
              detached={false}
              toggle={close}
            />
          </div>
        )}
        {view === 'search' && <CommandBar port={port} />}
        {(view === 'create' || view === 'group' || view === 'new') && (
          <NewDialog key={panel!.stamp} view={view} id={panel?.id} after={goChat} />
        )}
        {rename && <Rename chat={rename} close={() => setRename(undefined)} />}
      </div>
      <FloatingScreen />
    </WorkspaceContext.Provider>
  )
}

export function App() {
  const appearance = useAppearance()
  const instance = useInstance()
  const { state: all, status, refresh, refreshModels, pair, models, providers } = instance
  const [id, created] = useState('')
  // Each window shows one Workspace. The server decides which ones this person can open.
  const [saved, choose] = useSavedWorkspace(all?.device)
  const place = useMemo<Place | undefined>(() => {
    if (!all) return
    const people = all as PeopleState
    const current = currentWorkspace(people, saved)
    return {
      all: people,
      current,
      workspaces: people.workspaces ?? [current],
      person: people.person ?? 'owner',
      instanceOwner: (people.person ?? 'owner') === 'owner',
      choose,
    }
  }, [all, saved, choose])
  const state = useMemo(
    () => (all && place ? inWorkspace(all as PeopleState, place.current.id) : undefined),
    [all, place],
  )
  return (
    <div
      className="rk-app"
      data-joined={appearance.theme.scene?.joined || undefined}
      data-artwork={appearance.theme.scene ? true : undefined}
      data-material={
        appearance.theme.scene?.treatment === 'Theme'
          ? undefined
          : appearance.theme.scene?.treatment
      }
      data-selection={appearance.theme.scene?.overrides?.selection ? true : undefined}
      data-model-fill={
        appearance.theme.scene?.overrides?.model || appearance.theme.scene?.pill ? true : undefined
      }
      data-imported={appearance.theme.imported ? true : undefined}
      data-scene={appearance.theme.preset}
      data-trip={appearance.theme.trip}
      data-density={appearance.theme.density}
      data-wallpaper={appearance.theme.wallpaper.kind}
      data-desktop={window.rinkieDesktop?.platform}
      data-ghoul={appearance.dark ? 'dark' : 'light'}
      data-motion={
        String((appearance.style as Record<string, string>)['--motion']) === '0ms' ? 'off' : 'on'
      }
      style={appearance.style}
    >
      <SceneContext.Provider value={appearance.media}>
        <PlaceContext.Provider value={place ?? null}>
          {appearance.background}
          {!state ? (
            status === 'pair' ? (
              <Pair pair={pair} refresh={refresh} />
            ) : (
              <Welcome>
                <Mark working={status === 'loading'} size={40} />
                {status === 'offline' ? (
                  <>
                    <h1>Couldn’t reach Rinkie</h1>
                    <p>{instance.error}</p>
                    <Button onClick={() => void refresh()}>Retry</Button>
                  </>
                ) : (
                  <p role="status">Opening your workspace…</p>
                )}
              </Welcome>
            )
          ) : !state.rinks.length && place && !place.current.personal ? (
            <EmptyWorkspace
              refresh={refresh}
              create={
                <CreateRink
                  models={models}
                  providers={providers}
                  previous={[]}
                  refreshModels={refreshModels}
                  after={async (key) => {
                    created(key)
                    await refresh()
                  }}
                />
              }
            />
          ) : !state.rinks.length ? (
            <Welcome>
              <CreateRink
                models={models}
                providers={providers}
                previous={[]}
                refreshModels={refreshModels}
                after={async (key) => {
                  created(key)
                  await refresh()
                }}
              />
            </Welcome>
          ) : (
            <AnswerDrafts key={state.device + id} decisions={state.decisions}>
              <RecordingSession key={state.device}>
                <Room
                  key={place?.current.id}
                  state={state}
                  appearance={appearance}
                  instance={instance}
                />
              </RecordingSession>
            </AnswerDrafts>
          )}
        </PlaceContext.Provider>
      </SceneContext.Provider>
    </div>
  )
}
