import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Bell, ChevronRight } from 'lucide-react'
import { Button, Dialog, Switch } from '@ghoul/ui'
import { rinkName } from '../profile/types.ts'
import { useApp } from '../client.ts'
import { Field, TimeField } from '../ghoul/index.ts'
import type { AlertOptions, AlertState, DesktopAlerts as Bridge, NoticeTarget } from '../desktop.ts'
import './desktop-alerts.css'

const bridge = window.rinkieDesktop?.alerts

// Always resolve the notice against fresh, paired workspace data. A click never
// answers a question, approves an action or changes a notice's read state.
export function DesktopNoticeRoute({ online }: { online: boolean }) {
  const { state, refresh, open, goChat, toast } = useApp()
  const [target, setTarget] = useState<NoticeTarget>()
  const [fresh, refreshed] = useState<NoticeTarget>()
  useEffect(() => bridge?.onOpen(setTarget), [])
  useEffect(() => {
    if (!target) return
    if (!online) {
      toast('Offline. Rinkie will open this notice after reconnecting.')
      return
    }
    // The event stream can reconnect before the workspace snapshot catches up.
    let active = true
    void refresh().then(() => {
      if (active) refreshed(target)
    })
    return () => {
      active = false
    }
  }, [target, online, refresh, toast])
  useEffect(() => {
    if (!target || fresh !== target || !online) return
    setTarget(undefined)
    refreshed(undefined)
    const item = state.device === target.device && state.notices.find((n) => n.id === target.notice)
    if (!item || !state.chats.some((c) => c.id === item.chat)) {
      toast('This notice isn’t available on this device.')
      return
    }
    const run = state.runs.find((r) => r.id === item.run && r.chat === item.chat)
    const reply =
      run &&
      state.messages.findLast(
        (m) =>
          m.run === run.id &&
          m.role === 'assistant' &&
          m.chat === item.chat &&
          m.created <= item.created,
      )
    const source = run?.origin ?? state.runs.find((r) => r.id === run?.root)?.origin
    const origin = state.messages.find((m) => m.id === source && m.chat === item.chat)
    toast('')
    goChat(item.chat, reply?.id ?? origin?.id)
    if (run && (!reply || run.state === 'waiting' || run.state === 'failed'))
      open('activity', run.id)
  }, [target, fresh, online, state, open, goChat, toast])
  return null
}

function summary(s: AlertState) {
  if (s.permission === 'unavailable') return 'Unavailable'
  if (s.permission === 'denied' || s.permission === 'muted') return 'Blocked by macOS'
  if (!s.enabled) return 'Off'
  if (s.permission === 'ask') return 'Permission needed'
  if (s.offline) return 'Offline'
  if (s.error) return 'Check settings'
  return 'On'
}

function permissionText({ permission, enabled }: AlertState, busy: boolean) {
  switch (permission) {
    case 'muted':
    case 'denied':
      return enabled
        ? 'Alerts are on here, but macOS is blocking them.'
        : 'Alerts are off. macOS is blocking notifications.'
    case 'ask':
      return busy
        ? 'Choose Allow in the macOS notification. Look under Options if needed.'
        : 'macOS will ask when you turn on alerts.'
    case 'center':
      return 'Notification Center is on. Desktop banners are off.'
    case 'banners':
      return 'Desktop banners are on. Notification Center is off.'
    case 'lock':
      return 'macOS allows Lock Screen notifications only.'
    case 'allowed':
      return 'macOS allows notifications.'
    case 'unavailable':
      return 'This build can’t check macOS notification permissions.'
  }
}

export function DesktopAlerts() {
  const {
    state: { device },
  } = useApp()
  const [show, setShow] = useState(false)
  const [state, update] = useState<AlertState>()
  const [error, fail] = useState('')
  useEffect(() => {
    if (!bridge) return
    let active = true
    const load = () =>
      bridge.read(device).then(
        (s) => {
          if (active) {
            update(s)
            fail('')
          }
        },
        () => {
          if (active) fail('Couldn’t check desktop alerts. Reopen this window to try again.')
        },
      )
    void load()
    const off = bridge.onChange(load)
    window.addEventListener('focus', load)
    return () => {
      active = false
      off()
      window.removeEventListener('focus', load)
    }
  }, [device, show])
  if (!bridge) return null
  return (
    <>
      <button
        type="button"
        className="rk-row act-alert-link"
        aria-haspopup="dialog"
        onClick={() => setShow(true)}
      >
        <Bell size={16} aria-hidden />
        <span>Desktop alerts</span>
        <small>{error ? 'Unavailable' : state ? summary(state) : 'Checking…'}</small>
        <ChevronRight size={14} aria-hidden />
      </button>
      <Dialog open={show} title="Desktop alerts on this Mac" onClose={() => setShow(false)}>
        {error ? (
          <p role="alert">{error}</p>
        ) : !state ? (
          <p role="status">Checking permissions…</p>
        ) : (
          show && (
            <Choices state={state} alerts={bridge} update={update} close={() => setShow(false)} />
          )
        )}
      </Dialog>
    </>
  )
}

function Choices({
  state,
  alerts,
  update,
  close,
}: {
  state: AlertState
  alerts: Bridge
  update(state: AlertState): void
  close(): void
}) {
  const {
    state: { device, rinks },
  } = useApp()
  const [revision] = useState(state.revision)
  const [draft, edit] = useState<AlertOptions>(
    state.options ?? { preview: false, rinks: null, quiet: null },
  )
  const fields = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const area = fields.current!
    // Resizing can hide a time field while arrow keys still change its value.
    const resize = new ResizeObserver(() => {
      area.querySelector('label:focus-within, :focus')?.scrollIntoView({ block: 'nearest' })
    })
    resize.observe(area)
    return () => resize.disconnect()
  }, [])
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      alerts.cancel()
    }
  }, [alerts])
  const [busy, working] = useState(false)
  const [error, fail] = useState('')
  const { quiet, preview, rinks: selection } = draft
  const blocked = state.permission === 'denied' || state.permission === 'muted'
  const unavailable = state.permission === 'unavailable'
  const changed = state.revision !== revision && !busy
  const invalid =
    !selection?.length && selection !== null
      ? 'Choose which Rinks can alert you.'
      : quiet && (!quiet.start || !quiet.end || quiet.start === quiet.end)
        ? 'Choose a start and a different end time.'
        : ''
  const label = state.enabled ? 'Save' : 'Turn on alerts'
  const progress = state.permission === 'ask' ? 'Waiting for macOS…' : 'Saving…'
  async function save(value: AlertOptions | null) {
    working(true)
    fail('')
    try {
      const saved = await alerts.save(device, revision, value)
      if (!mounted.current) return
      update(saved)
      if (!saved.error && saved.enabled === !!value && saved.revision !== revision) close()
    } catch {
      fail('Couldn’t save. Try again from the active Rinkie window.')
    } finally {
      working(false)
    }
  }
  return (
    <>
      <div ref={fields} className="act-alerts" aria-busy={busy}>
        <p>
          Once you open this Instance, get new, unread notices until you quit Rinkie, even with all
          its windows closed.
        </p>
        <div className="act-alert-system">
          <span role="status">{permissionText(state, busy)}</span>
          {!unavailable && state.permission !== 'ask' && (
            <button
              type="button"
              className="rk-command"
              onClick={() =>
                void alerts
                  .settings()
                  .catch(() => fail('Open System Settings → Notifications → Rinkie.'))
              }
            >
              Notification Settings <ArrowUpRight size={14} aria-hidden />
            </button>
          )}
        </div>
        {!blocked && !unavailable && (
          <>
            <div>
              <Switch
                label="Show names and notice text"
                checked={preview}
                disabled={busy || changed}
                onChange={() => edit({ ...draft, preview: !preview })}
              />
              <p>
                {preview
                  ? 'Details may appear on the Lock Screen.'
                  : 'Private alerts say “New notice” without names or details.'}
              </p>
            </div>
            <div>
              <Switch
                label="All Rinks, including new ones"
                checked={selection === null}
                disabled={busy || changed}
                onChange={() =>
                  edit({ ...draft, rinks: selection ? null : rinks.map((r) => r.id) })
                }
              />
              {selection && (
                <div className="act-alert-rinks" role="group" aria-label="Choose Rinks">
                  {rinks.map((r) => (
                    <label key={r.id}>
                      <input
                        type="checkbox"
                        checked={selection.includes(r.id)}
                        disabled={busy || changed}
                        onChange={(e) =>
                          edit({
                            ...draft,
                            rinks: e.target.checked
                              ? [...selection, r.id]
                              : selection.filter((id) => id !== r.id),
                          })
                        }
                      />
                      <bdi>{rinkName(r, rinks)}</bdi>
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div>
              <Switch
                label="Quiet hours"
                checked={!!quiet}
                disabled={busy || changed}
                onChange={() => edit({ ...draft, quiet: quiet ? null : { start: '', end: '' } })}
              />
              {quiet && (
                <>
                  <div className="act-alert-times">
                    <Field label="From">
                      <TimeField
                        label="From"
                        disabled={busy || changed}
                        value={quiet.start}
                        onChange={(start) => edit({ ...draft, quiet: { ...quiet, start } })}
                      />
                    </Field>
                    <Field label="To">
                      <TimeField
                        label="To"
                        disabled={busy || changed}
                        value={quiet.end}
                        onChange={(end) => edit({ ...draft, quiet: { ...quiet, end } })}
                      />
                    </Field>
                  </div>
                  <p>
                    During these hours on this Mac, notices stay in Needs you without a desktop
                    alert.
                  </p>
                </>
              )}
            </div>
          </>
        )}
        {state.offline && (
          <p role="status">Offline. Rinkie will reconnect to check for new notices.</p>
        )}
        {changed ? (
          <p role="alert">
            Settings changed in another window. Reopen desktop alerts to review them.
          </p>
        ) : (
          (error || state.error) && <p role="alert">{error || state.error}</p>
        )}
        {!blocked && invalid && <p role="status">{invalid}</p>}
      </div>
      <footer>
        {state.enabled && (
          <Button variant="quiet" disabled={busy || changed} onClick={() => void save(null)}>
            Turn off alerts
          </Button>
        )}
        <Button variant="quiet" onClick={close}>
          {blocked || unavailable || changed ? 'Done' : 'Cancel'}
        </Button>
        {!blocked && !unavailable && !changed && (
          <Button disabled={busy || !!invalid} onClick={() => void save(draft)}>
            {busy ? progress : label}
          </Button>
        )}
      </footer>
    </>
  )
}
