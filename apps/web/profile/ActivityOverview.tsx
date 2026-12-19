import { computerName } from '../computers/name.ts'
import { activityPlace, useReadingPlace } from '../activity/place.ts'
import { rinkName } from '../profile/types.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IconButton, Switch } from '@ghoul/ui'
import {
  ArrowLeft,
  Brain,
  Check,
  CircleAlert,
  CircleHelp,
  ChevronRight,
  Clock3,
  FolderOpen,
  History,
  Monitor,
  Plus,
  Square,
} from 'lucide-react'
import type { Computer, Rink, Rule } from '../../../packages/contracts/index.ts'
import { Activity } from '../activity/index.tsx'
import { focusNext, useRefocus } from '../activity/shared.tsx'
import { describe, useApp, WorkspaceContext } from '../client.ts'
import {
  currentWork,
  readLocal,
  relatedQuestions,
  running,
  verbs,
  workState,
  writeLocal,
} from '../instance.ts'
import { when } from '../Message.tsx'
import { liveLine, LiveText, WorkIcon } from '../Runs.tsx'
import { RoutineForm } from './RoutineForm.tsx'
import { setRoutineEnabled, useRoutineSchedule } from './routines.ts'

function ComputerCard({ computer, rink }: { computer?: Computer; rink: Rink }) {
  const app = useApp()
  const setup = !computer || computer.location === 'unconfigured'
  const status = setup
    ? undefined
    : computer.control === app.state.device
      ? 'You control'
      : computer.state === 'sleeping'
        ? 'Asleep'
        : computer.state.charAt(0).toUpperCase() + computer.state.slice(1)
  return (
    <button
      type="button"
      className="rk-rink-row rk-rink-computer"
      onClick={() => app.open('computers', computer?.id ?? 'rink:' + rink.id)}
    >
      <Monitor size={17} aria-hidden />
      <span>
        {computer
          ? computerName(computer, app.state)
          : rinkName(rink, app.state.rinks) + '’s Computer'}
      </span>
      {status && <small>{status}</small>}
      <ChevronRight size={16} aria-hidden />
    </button>
  )
}

function HubRoutine({ rule, edit }: { rule: Rule; edit: () => void }) {
  const app = useApp()
  const schedule = useRoutineSchedule(rule)
  const [pending, setPending] = useState<boolean>()
  const [error, setError] = useState('')
  async function toggle(enabled: boolean) {
    setPending(enabled)
    setError('')
    try {
      await setRoutineEnabled(rule, enabled)
      await app.refresh()
    } catch (cause) {
      setError(describe(cause))
    } finally {
      setPending(undefined)
    }
  }
  return (
    <div className="rk-rink-routine">
      <button type="button" className="rk-rink-row" onClick={edit}>
        <Clock3 size={17} aria-hidden />
        <span>
          {rule.title}
          <small>{schedule}</small>
        </span>
      </button>
      <Switch
        label=""
        aria-label={rule.title}
        checked={pending ?? rule.enabled}
        disabled={pending !== undefined}
        onChange={(e) => void toggle(e.target.checked)}
      />
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

// Keep the shared Activity controls and their links inside the individual inspector.
function WorkDetails({ rink, id }: { rink: string; id?: string }) {
  const app = useApp()
  return (
    <WorkspaceContext.Provider
      value={{
        ...app,
        open(view, target, setupDecision) {
          if (view === 'library') {
            const file = app.state.files.find((f) => f.file + ':' + f.version === target)
            return app.open(
              'rink',
              (file?.rink ?? rink) + '/library' + (target ? '/' + target : ''),
            )
          }
          if (view !== 'activity') return app.open(view, target, setupDecision)
          const owner = app.state.runs.find((r) => r.id === target)?.rink ?? rink
          app.open('rink', owner + '/activity' + (target ? '/' + target : ''))
        },
      }}
    >
      <Activity rink={rink} id={id} />
    </WorkspaceContext.Provider>
  )
}

/**
 * What happened for this Rink since this device last left its Activity.
 * Only recorded facts: finished work, open questions, saved files and memories.
 */
// Opening work from the summary remounts the profile. Keep the same starting
// point until the person leaves the page, then read the stored time again.
const sessionSince = new Map<string, string | null>()
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) sessionSince.clear()
  })
function AwaySummary({ rink }: { rink: Rink }) {
  const app = useApp()
  const key = 'rinkie.activitySeen.' + rink.id
  const [since] = useState(() => {
    if (!sessionSince.has(rink.id)) sessionSince.set(rink.id, readLocal<string | null>(key, null))
    return sessionSince.get(rink.id) ?? null
  })
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const save = () => writeLocal(key, new Date().toISOString())
    const hidden = () => {
      if (document.hidden) save()
    }
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', hidden)
      save()
    }
  }, [key])
  if (!since) return null
  const after = (at: string) => Date.parse(at) > Date.parse(since)
  const go = (view: string) => app.open('rink', rink.id + '/' + view)
  const finished = app.state.runs.filter(
    (r) => r.rink === rink.id && !r.parent && !running(r) && after(r.updated),
  )
  const asked = app.state.decisions.filter(
    (d) =>
      !d.resolved &&
      after(d.created) &&
      app.state.runs.some((r) => r.id === d.run && r.rink === rink.id),
  )
  const files = [
    ...new Map(
      app.state.files.filter((f) => f.rink === rink.id && after(f.created)).map((f) => [f.file, f]),
    ).values(),
  ]
  const remembered = app.state.memories.filter((m) => m.rink === rink.id && after(m.created))
  const count = finished.length + asked.length + files.length + remembered.length
  const label = 'Since ' + when(since)
  if (!count) return null
  return (
    <div className="rk-rink-away">
      <button
        type="button"
        className="rk-rink-row"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <History size={16} aria-hidden />
        <span>Changes while away</span>
        <small>{count}</small>
        <ChevronRight size={13} aria-hidden />
      </button>
      {open && <p className="rk-rink-away-since">{label}</p>}
      {open && (
        <ul aria-label={'Changes while away, ' + label.toLowerCase()}>
          {asked.map((d) => (
            <li key={d.id}>
              <button type="button" className="rk-rink-row" onClick={() => app.open('needs')}>
                <CircleHelp size={15} aria-hidden />
                <span>{d.question}</span>
                <small>Needs you</small>
              </button>
            </li>
          ))}
          {finished.map((r) => (
            <li key={r.id}>
              <button type="button" className="rk-rink-row" onClick={() => go('activity/' + r.id)}>
                {r.state === 'failed' ? (
                  <CircleAlert size={15} aria-hidden />
                ) : r.state === 'done' ? (
                  <Check size={15} aria-hidden />
                ) : (
                  <Square size={15} aria-hidden />
                )}
                <span>
                  {(r.kind === 'chat' && app.state.messages.find((m) => m.id === r.origin)?.body) ||
                    r.title}
                </span>
                <small>{verbs[r.state]}</small>
              </button>
            </li>
          ))}
          {files.map((f) => (
            <li key={f.file}>
              <button type="button" className="rk-rink-row" onClick={() => go('library/' + f.file)}>
                <FolderOpen size={15} aria-hidden />
                <span>{f.name}</span>
                <small>Saved</small>
              </button>
            </li>
          ))}
          {remembered.map((m) => (
            <li key={m.id}>
              <button type="button" className="rk-rink-row" onClick={() => go('settings/memory')}>
                <Brain size={15} aria-hidden />
                <span>{m.body}</span>
                <small>Remembered</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function ActivityOverview({ rink, selected }: { rink: Rink; selected?: string }) {
  const app = useApp()
  const place = activityPlace(app.state.device, rink.id)
  const [show, select] = useState(place.open && !selected ? 'all' : 'overview')
  const reading = useReadingPlace(app.state.device + '/' + rink.id + '/' + (selected ?? show))
  function setShow(value: 'overview' | 'all') {
    place.open = value === 'all'
    select(value)
  }
  const runs = app.state.runs.filter((r) => r.rink === rink.id)
  const current = currentWork(runs)
  const [editing, edit] = useState<Rule | 'new'>()
  const routines = app.state.routines.filter((r) => r.rink === rink.id)
  const computers = app.state.computers.filter(
    (c) => c.owner === rink.id || c.members.includes(rink.id),
  )
  const go = (view: string) => app.open('rink', rink.id + '/' + view)
  useRefocus()
  const search = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)
  useLayoutEffect(() => {
    if (show !== 'overview' || !returning.current) return
    returning.current = false
    search.current?.focus()
  }, [show])

  if (show !== 'overview' || selected) {
    return (
      <div ref={reading} className="rk-rink-overview">
        {show === 'all' && (
          <button
            className="rk-rink-back"
            type="button"
            onClick={() => {
              returning.current = true
              setShow('overview')
            }}
          >
            <ArrowLeft size={14} aria-hidden /> Activity
          </button>
        )}
        <WorkDetails rink={rink.id} id={show === 'all' ? undefined : selected} />
      </div>
    )
  }

  return (
    <div ref={reading} className="rk-rink-overview">
      <h3>
        Current work
        {runs.some((r) => !running(r)) && (
          <IconButton
            size="small"
            variant="quiet"
            ref={search}
            data-activity-history
            label="Search activity history"
            title="Search activity history"
            onClick={() => {
              focusNext('.rk-rink-back')
              setShow('all')
            }}
          >
            <History size={14} />
          </IconButton>
        )}
      </h3>
      {current.length === 0 && <p className="rk-rink-empty">Ready when you are.</p>}
      {current.map((run) => {
        const status = workState(run, app.state)
        const title =
          run.kind === 'chat' && !run.parent
            ? (app.state.chats.find((c) => c.id === run.chat)?.title ?? run.title)
            : run.title
        const line = liveLine(run, app.state)
        return (
          <div key={run.id} className="rk-rink-job">
            <button
              className="rk-rink-step"
              type="button"
              data-run={run.id}
              onClick={() => go('activity/' + run.id)}
            >
              <WorkIcon run={run} size={17} />
              <span>
                <strong dir="auto">{title}</strong>
                <small>
                  <LiveText
                    live={['running', 'checking'].includes(status)}
                    text={[
                      run.kind === 'chat' && run.parent && 'Follow-up',
                      line && line !== title ? line : verbs[status],
                      ...relatedQuestions(run, app.state).map((d) => d.question),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                </small>
              </span>
              <ChevronRight size={12} aria-hidden />
            </button>
          </div>
        )
      })}
      {computers.length > 1 && <h3>Computers</h3>}
      {computers.length ? (
        computers.map((computer) => (
          <ComputerCard key={computer.id} computer={computer} rink={rink} />
        ))
      ) : (
        <ComputerCard rink={rink} />
      )}
      <h3>
        <button type="button" onClick={() => go('routines')}>
          Routines <ChevronRight size={14} aria-hidden />
        </button>
        <button type="button" aria-label="New routine" onClick={() => edit('new')}>
          <Plus size={15} aria-hidden /> New
        </button>
      </h3>
      {routines.map((rule) => (
        <HubRoutine key={rule.id} rule={rule} edit={() => edit(rule)} />
      ))}
      {editing && (
        <RoutineForm
          rink={rink}
          rule={editing === 'new' ? undefined : editing}
          close={() => edit(undefined)}
        />
      )}
      <AwaySummary rink={rink} />
    </div>
  )
}
