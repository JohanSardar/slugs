import { computerName } from '../computers/name.ts'
import { useId, useMemo, useState } from 'react'
import { Button, Dialog, Switch } from '@ghoul/ui'
import { Pencil, Play, Plus, Webhook } from 'lucide-react'
import type { Message, Slug, Rule, Run } from '../../../packages/contracts/index.ts'
import { describe, post, useApp } from '../client.ts'
import { verbs } from '../instance.ts'
import { effortLabel } from '../Setup.tsx'
import { Field } from '../ghoul/index.ts'
import { modelName } from '../settings/ModelMark.tsx'
import { OpenView, ProfileNotice } from './Feedback.tsx'
import { PanelPage } from './PanelPage.tsx'
import { RoutineForm } from './RoutineForm.tsx'
import { RoutineRow } from './RoutineRow.tsx'
import { DateSummary, formatRoutineTime } from './RoutineDates.tsx'
import { setRoutineEnabled, useRoutineStatus } from './routines.ts'
import { readSchedule, scheduleText } from './schedule.ts'
import { formatStamp, localTimeZone, makeRequestId, timeZoneLabel } from './types.ts'
import './routines.css'

type RoutineActivity = { latest?: Run; checked?: Run; message?: Message }

function RoutineProgress({
  rule,
  activity,
  destination,
}: {
  rule: Rule
  activity?: RoutineActivity
  destination?: string
}) {
  const { goChat, open } = useApp()
  const status = useRoutineStatus(rule)
  const { latest, checked, message } = activity ?? {}
  const stamp = (value: string, precise = false) => (
    <time dateTime={value}>
      {precise ? formatRoutineTime(value, rule.zone) : formatStamp(value, rule.zone)}
    </time>
  )
  const runLink = (run: Run, label: string) => (
    <OpenView
      label={`${label} for ${rule.title}, ${formatStamp(run.updated, rule.zone)}`}
      onClick={() => open('slug', rule.slug + '/activity/' + run.id)}
    >
      {stamp(run.updated)}
    </OpenView>
  )
  return (
    <dl className="rk-routine-times">
      {destination && (
        <>
          <dt>Conversation</dt>
          <dd>
            <OpenView onClick={() => goChat(rule.chat)}>{destination}</OpenView>
          </dd>
        </>
      )}
      <DateSummary iso={rule.starts_at} zone={rule.zone} />
      <DateSummary iso={rule.ends_at} zone={rule.zone} end />
      <dt>Next run</dt>
      <dd>
        {status ??
          (rule.next_at ? stamp(rule.next_at, !!(rule.starts_at || rule.ends_at)) : 'On event')}
      </dd>
      {latest && latest.state !== 'done' && (
        <>
          <dt>{verbs[latest.state]}</dt>
          <dd>
            {runLink(latest, verbs[latest.state])}
            {latest.state === 'stopped' && latest.result && <div>{latest.result}</div>}
          </dd>
        </>
      )}
      <dt>Last checked</dt>
      <dd>{checked ? runLink(checked, 'Last check') : 'Not yet'}</dd>
      {message && (
        <>
          <dt>Last message</dt>
          <dd>
            <OpenView
              label={`Open last message for ${rule.title}, ${formatStamp(message.created, rule.zone)}`}
              onClick={() => goChat(message.chat, message.id)}
            >
              {stamp(message.created)}
            </OpenView>
          </dd>
        </>
      )}
      {checked?.quiet && (
        <>
          <dt>Quiet check</dt>
          <dd className="rk-routine-quiet">{checked.result || 'No message sent'}</dd>
        </>
      )}
    </dl>
  )
}

/** The latest run, finished check and message a routine produced. */
function useRoutineActivity(rule: Rule): RoutineActivity {
  const { state } = useApp()
  return useMemo(() => {
    const found: RoutineActivity = {}
    const done = new Set<string>()
    for (const run of state.runs) {
      if (run.routine !== rule.id || run.slug !== rule.slug || run.chat !== rule.chat) continue
      if (!found.latest || run.updated >= found.latest.updated) found.latest = run
      if (run.state !== 'done') continue
      if (!found.checked || run.updated >= found.checked.updated) found.checked = run
      done.add(run.id)
    }
    for (const message of state.messages)
      if (message.run && done.has(message.run) && message.role === 'assistant')
        found.message = message
    return found
  }, [state.runs, state.messages, rule.id, rule.slug, rule.chat])
}

function RoutineDetail({ rule, edit }: { rule: Rule; edit: () => void }) {
  const app = useApp()
  const id = useId()
  const activity = useRoutineActivity(rule)
  const schedule = readSchedule(rule)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [testing, setTesting] = useState(false)
  const [context, setContext] = useState('')
  async function act(work: () => Promise<string>) {
    setBusy(true)
    setError('')
    try {
      const said = await work()
      await app.refresh()
      app.toast(said)
      setTesting(false)
    } catch (cause) {
      setError(describe(cause))
    } finally {
      setBusy(false)
    }
  }
  const computer = app.state.computers.find((c) => c.id === rule.computer)
  const overrides = [
    rule.computer && (computer ? computerName(computer, app.state) : 'Computer unavailable'),
    rule.model && modelName(rule.model, app.models),
    rule.effort && effortLabel(rule.effort),
  ].filter(Boolean)
  return (
    <div className="rk-routine-detail">
      <div className="rk-routine-switch">
        <div>
          <strong>{rule.title}</strong>
          <small>
            {scheduleText(rule)}
            {rule.zone !== localTimeZone() && ' · ' + timeZoneLabel(rule.zone)}
          </small>
        </div>
        <Switch
          label=""
          aria-label={'Enable ' + rule.title}
          checked={rule.enabled}
          disabled={busy}
          onChange={(e) => {
            const on = e.target.checked
            void act(async () => {
              await setRoutineEnabled(rule, on)
              return (on ? 'Enabled' : 'Paused') + ` “${rule.title}”.`
            })
          }}
        />
      </div>
      {error && !testing && <ProfileNotice message={error} />}
      <div className="rk-routine-commands">
        <Button variant="quiet" size="small" onClick={edit}>
          <Pencil size={14} aria-hidden /> Edit
        </Button>
        <Button
          variant="quiet"
          size="small"
          disabled={!rule.enabled || busy}
          title={rule.enabled ? undefined : 'Enable the routine to run it'}
          onClick={() =>
            void act(async () => {
              await post('routines/' + encodeURIComponent(rule.id) + '/fire', {
                request: makeRequestId(),
                version: rule.version,
              })
              return `Started “${rule.title}”.`
            })
          }
        >
          <Play size={14} aria-hidden /> Run now
        </Button>
        {schedule.kind === 'event' && (
          <Button
            variant="quiet"
            size="small"
            disabled={!rule.enabled || busy}
            onClick={() => {
              setContext('')
              setError('')
              setTesting(true)
            }}
          >
            <Webhook size={14} aria-hidden /> Send test event
          </Button>
        )}
      </div>
      <p className="rk-routine-prompt">{rule.instruction}</p>
      <RoutineProgress
        rule={rule}
        activity={activity}
        destination={app.state.chats.find((c) => c.id === rule.chat)?.title}
      />
      {overrides.length > 0 && <p className="rk-pr-hint">Uses {overrides.join(' · ')}</p>}
      {schedule.kind === 'event' && (
        <Dialog
          open={testing}
          title={`Send “${schedule.name}”`}
          onClose={() => {
            if (!busy) setTesting(false)
          }}
        >
          <Field
            label="Event details"
            id={id + '-context'}
            aside="optional"
            hint="Every enabled routine waiting for this event runs."
          >
            <textarea
              id={id + '-context'}
              className="rk-text rk-pr-mono"
              rows={4}
              placeholder='{"release":"v1.4.2"}'
              value={context}
              onChange={(e) => setContext(e.target.value)}
            />
          </Field>
          <footer>
            {error && <ProfileNotice message={error} />}
            <Button variant="quiet" disabled={busy} onClick={() => setTesting(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const { runs } = await post<{ runs: string[] }>('triggers', {
                    name: schedule.name,
                    request: makeRequestId(),
                    context,
                  })
                  return runs.length
                    ? `Started ${runs.length} ${runs.length === 1 ? 'run' : 'runs'}.`
                    : 'No enabled routine is waiting for this event.'
                })
              }
            >
              {busy ? 'Sending…' : 'Send event'}
            </Button>
          </footer>
        </Dialog>
      )}
    </div>
  )
}

export function RoutinesView({ slug, selected }: { slug: Slug; selected?: string }) {
  const app = useApp()
  const routines = app.state.routines.filter((r) => r.slug === slug.id)
  const current = routines.find((r) => r.id === selected)
  const [editing, setEditing] = useState(false)
  const go = (view: string) => app.open('slug', slug.id + '/' + view)
  return (
    <PanelPage
      title={current ? 'Routine' : 'Routines'}
      back={current ? 'Routines' : 'Activity'}
      onBack={() => go(current ? 'routines' : 'activity')}
      action={
        !current && (
          <Button variant="quiet" size="small" onClick={() => go('routines/new')}>
            <Plus size={14} aria-hidden /> New
          </Button>
        )
      }
    >
      {current ? (
        <RoutineDetail key={current.id} rule={current} edit={() => setEditing(true)} />
      ) : routines.length ? (
        <div className="rk-routine-list">
          {routines.map((rule) => (
            <RoutineRow key={rule.id} rule={rule} />
          ))}
        </div>
      ) : (
        <p className="rk-pr-empty">
          No routines yet. Create one here or ask {slug.name} in chat to do something on a schedule.
        </p>
      )}
      {(selected === 'new' || (editing && current)) && (
        <RoutineForm
          key={current?.id ?? 'new'}
          slug={slug}
          rule={current}
          close={() => {
            if (current) setEditing(false)
            else go(routines.length ? 'routines' : 'activity')
          }}
        />
      )}
    </PanelPage>
  )
}
