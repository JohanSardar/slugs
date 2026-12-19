import { computerName } from '../computers/name.ts'
import { useId, useMemo, useState } from 'react'
import { Button, Dialog, Popover, Switch, TextField } from '@ghoul/ui'
import { Check, ChevronRight, Link2 } from 'lucide-react'
import type { Rink, Rule } from '../../../packages/contracts/index.ts'
import { describe, post, useApp } from '../client.ts'
import { effortLabel, ModelList } from '../Setup.tsx'
import { locations } from '../computers/Settings.tsx'
import { canUseComputer } from '../composer/ComputerPicker.tsx'
import { DateTimeField, DayPicker, Field, Segmented, Select, TimeField } from '../ghoul/index.ts'
import { ModelMark, modelName } from '../settings/ModelMark.tsx'
import { PickerButton, SearchPicker } from '../settings/SearchPicker.tsx'
import { ProfileNotice } from './Feedback.tsx'
import { dateField, RoutineDate, savedDate, type SavedDate } from './RoutineDates.tsx'
import {
  intervals,
  intervalText,
  readSchedule,
  scheduleText,
  writeSchedule,
  type Interval,
  type Schedule,
} from './schedule.ts'
import { listTimeZones, localTimeZone, timeZoneLabel } from './types.ts'

const kinds = [
  { value: 'time', label: 'At a time' },
  { value: 'once', label: 'Once' },
  { value: 'every', label: 'Every interval' },
  { value: 'event', label: 'On webhook' },
] as const
type Kind = (typeof kinds)[number]['value']

// Each choice keeps its own values, so trying another one loses nothing.
type Draft = {
  title: string
  chat: string
  zone: string
  instruction: string
  model: string | null
  effort: string | null
  kind: Kind
  time: string
  days: number[]
  every: Interval
  at: string
  event: string
  /** A cron expression in use instead of the choices above. */
  cron: string | null
  start?: SavedDate
  end?: SavedDate
  computer: string | null
  enabled: boolean
}

function nextHour() {
  const at = new Date(Date.now() + 3_600_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    [at.getFullYear(), pad(at.getMonth() + 1), pad(at.getDate())].join('-') +
    'T' +
    pad(at.getHours()) +
    ':00'
  )
}

function open(rule: Rule | undefined, chat: string): Draft {
  const draft: Draft = {
    title: '',
    chat,
    zone: localTimeZone(),
    instruction: '',
    model: null,
    effort: null,
    kind: 'time',
    time: '09:00',
    days: [1, 2, 3, 4, 5],
    every: '1h',
    at: nextHour(),
    event: '',
    cron: null,
    computer: null,
    enabled: true,
  }
  if (!rule) return draft
  const { title, zone, instruction, enabled } = rule
  Object.assign(draft, {
    title,
    zone,
    instruction,
    enabled,
    chat: rule.chat,
    model: rule.model ?? null,
    effort: rule.effort ?? null,
    computer: rule.computer ?? null,
    start: dateField(rule.starts_at, zone),
    end: dateField(rule.ends_at, zone, true),
  } satisfies Partial<Draft>)
  const saved = readSchedule(rule)
  if (saved.kind === 'cron') return { ...draft, cron: saved.cron }
  if (saved.kind === 'event') return { ...draft, kind: 'event', event: saved.name }
  return { ...draft, ...saved }
}

function scheduleOf(draft: Draft): Schedule {
  if (draft.cron !== null) return { kind: 'cron', cron: draft.cron }
  if (draft.kind === 'event') return { kind: 'event', name: draft.event }
  if (draft.kind === 'once') return { kind: 'once', at: draft.at }
  if (draft.kind === 'every') return { kind: 'every', every: draft.every }
  return { kind: 'time', days: draft.days, time: draft.time }
}

/** What still has to be filled in, in the order the form asks for it. */
function missing(draft: Draft) {
  if (!draft.title.trim()) return 'Enter a title.'
  if (!draft.chat) return 'Choose a conversation for this routine.'
  if (!draft.instruction.trim()) return 'Enter a prompt.'
  if (draft.cron !== null) {
    if (!draft.cron.trim()) return 'Enter a cron expression.'
  } else if (draft.kind === 'event' && !draft.event.trim()) return 'Enter an event name.'
  else if (draft.kind === 'once' && !draft.at.includes('T')) return 'Choose a date and time.'
  if (draft.cron !== null || draft.kind !== 'once') {
    if (draft.start && !draft.start.day) return 'Choose a start date.'
    if (draft.end && !draft.end.day) return 'Choose an end date.'
  }
}

function CopyWebhook() {
  const { toast } = useApp()
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="quiet"
      size="small"
      onClick={() =>
        void navigator.clipboard.writeText(location.origin + '/api/triggers').then(
          () => setCopied(true),
          () => toast('Clipboard unavailable.'),
        )
      }
    >
      {copied ? <Check size={14} aria-hidden /> : <Link2 size={14} aria-hidden />}
      <span aria-live="polite">{copied ? 'Webhook URL copied' : 'Copy webhook URL'}</span>
    </Button>
  )
}

export function RoutineForm({ rink, rule, close }: { rink: Rink; rule?: Rule; close: () => void }) {
  const app = useApp()
  const id = useId()
  const chats = app.state.chats.filter((c) => c.members.includes(rink.id))
  const main = chats.find((c) => c.kind === 'main') ?? chats[0]
  const [base, setBase] = useState(rule)
  const [initial, setInitial] = useState(() => open(rule, main?.id ?? ''))
  const [draft, setDraft] = useState(initial)
  const [advanced, setAdvanced] = useState(
    () => !!(initial.cron !== null || initial.start || initial.end || initial.computer),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const edit = (change: Partial<Draft>) => {
    setError('')
    setLeaving(false)
    setDraft((now) => ({ ...now, ...change }))
  }
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const latest = base && app.state.routines.find((r) => r.id === base.id)
  const changed = !!latest && latest.version !== base.version && !saving

  const zones = useMemo(() => {
    const all = listTimeZones()
    return (all.includes(draft.zone) ? all : [draft.zone, ...all])
      .map((value) => ({ value, label: timeZoneLabel(value) }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [draft.zone])
  const computers = app.state.computers.filter((c) => canUseComputer(c, rink.id))
  const chosen = draft.model ?? rink.model
  const model = app.models.find((m) => m.id === chosen)
  const efforts = model?.efforts ?? []
  const recurring = draft.cron !== null || draft.kind !== 'once'

  async function save() {
    const problem = missing(draft)
    if (problem) return setError(problem)
    setSaving(true)
    setError('')
    const schedule = scheduleOf(draft)
    // An untouched schedule keeps its exact text, so its next run stays where it was.
    const same =
      base &&
      draft.zone === initial.zone &&
      JSON.stringify(schedule) === JSON.stringify(scheduleOf(initial))
    const title = draft.title.trim()
    try {
      await post('routines', {
        ...(base ? { id: base.id, version: base.version } : {}),
        rink: rink.id,
        title,
        chat: draft.chat,
        instruction: draft.instruction.trim(),
        trigger: same ? base.trigger : writeSchedule(schedule),
        zone: draft.zone,
        starts_at: recurring ? savedDate(draft.start, draft.zone) : null,
        ends_at: recurring ? savedDate(draft.end, draft.zone) : null,
        model: draft.model,
        effort: draft.effort,
        computer: draft.computer,
        enabled: draft.enabled,
      })
      await app.refresh()
      app.toast(base ? `Updated “${title}”.` : `Created “${title}”.`)
      close()
    } catch (cause) {
      setError(describe(cause))
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      title={base ? 'Edit routine' : 'New routine'}
      onClose={() => {
        if (saving) return
        if (dirty) setLeaving(true)
        else close()
      }}
    >
      <form
        id={id}
        className="rk-routine-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!saving) void save()
        }}
      >
        <p>
          {rink.name} runs a prompt at a time, once, on an interval or when a webhook is called.
        </p>
        <Field label="Title" id={id + '-title'}>
          <input
            id={id + '-title'}
            className="rk-text"
            placeholder="Friday competitor summary"
            value={draft.title}
            onChange={(e) => edit({ title: e.target.value })}
          />
        </Field>
        <div className="rk-routine-pair">
          <Field label="Conversation" id={id + '-chat'}>
            <SearchPicker
              id={id + '-chat'}
              label="Conversation"
              size="medium"
              block
              value={draft.chat}
              onChange={(chat) => edit({ chat })}
              options={chats.map((c) => ({ value: c.id, label: c.title }))}
            />
          </Field>
          <Field label="Time zone" id={id + '-zone'}>
            <SearchPicker
              id={id + '-zone'}
              label="Time zone"
              size="medium"
              block
              align="end"
              value={draft.zone}
              onChange={(zone) => edit({ zone })}
              options={zones}
            />
          </Field>
        </div>
        <Field label="Prompt" id={id + '-prompt'}>
          <textarea
            id={id + '-prompt'}
            className="rk-text"
            rows={3}
            placeholder={'What should ' + rink.name + ' do each time?'}
            value={draft.instruction}
            onChange={(e) => edit({ instruction: e.target.value })}
          />
        </Field>
        <Field
          label="Model"
          hint={!model && app.providers.length > 0 && 'This model is unavailable right now.'}
        >
          <div className="rk-routine-model">
            <Popover
              label="Routine model"
              trigger={(props) => (
                <PickerButton
                  popover={props}
                  size="medium"
                  icon={<ModelMark id={chosen} />}
                  label={
                    'Model, ' + modelName(chosen, app.models) + (draft.model ? '' : ', default')
                  }
                  title={chosen}
                >
                  {modelName(chosen, app.models)}
                  {!draft.model && <small> Default</small>}
                </PickerButton>
              )}
            >
              {(done) => (
                <ModelList
                  models={app.models}
                  providers={app.providers}
                  selected={draft.model}
                  empty={rink.name + '’s default · ' + modelName(rink.model, app.models)}
                  onSelect={(next) => {
                    edit({ model: next || null })
                    done()
                  }}
                />
              )}
            </Popover>
            {(efforts.length > 0 || draft.effort) && (
              <Select
                label="Reasoning"
                value={draft.effort ?? ''}
                onChange={(effort) => edit({ effort: effort || null })}
                options={[
                  {
                    value: '',
                    label:
                      rink.effort && efforts.includes(rink.effort)
                        ? effortLabel(rink.effort)
                        : 'Default reasoning',
                    detail: rink.effort && efforts.includes(rink.effort) ? 'Default' : undefined,
                  },
                  ...(draft.effort && !efforts.includes(draft.effort)
                    ? [
                        {
                          value: draft.effort,
                          label: effortLabel(draft.effort),
                          detail: 'Unavailable',
                        },
                      ]
                    : []),
                  ...efforts.map((level) => ({ value: level, label: effortLabel(level) })),
                ]}
              />
            )}
          </div>
        </Field>

        <Field label="Schedule">
          <Segmented
            label="Schedule"
            block
            value={(draft.cron === null ? draft.kind : '') as Kind}
            options={kinds}
            onChange={(kind) => edit({ kind, cron: null })}
          />
          <div className="rk-routine-when">
            {draft.cron !== null ? (
              <p>
                {draft.cron.trim()
                  ? scheduleText({ trigger: draft.cron, zone: draft.zone })
                  : 'Enter a cron expression below.'}
                {' · Set by the cron expression under Advanced.'}
              </p>
            ) : draft.kind === 'time' ? (
              <>
                <div className="rk-routine-line">
                  <span>Run at</span>
                  <TimeField
                    label="Run at"
                    value={draft.time}
                    onChange={(time) => edit({ time })}
                  />
                </div>
                <DayPicker
                  label="Days"
                  value={draft.days.length ? draft.days : [0, 1, 2, 3, 4, 5, 6]}
                  onChange={(days) => days.length && edit({ days })}
                />
              </>
            ) : draft.kind === 'once' ? (
              <DateTimeField label="Run once at" value={draft.at} onChange={(at) => edit({ at })} />
            ) : draft.kind === 'every' ? (
              <div className="rk-routine-line">
                <span>Run every</span>
                <Select
                  label="Run every"
                  value={draft.every}
                  options={[
                    ...(intervals.includes(initial.every) ? [] : [initial.every]),
                    ...intervals,
                  ].map((value) => ({ value, label: intervalText(value) }))}
                  onChange={(every) => edit({ every })}
                />
              </div>
            ) : (
              <Field
                label="Event name"
                id={id + '-event'}
                hint="Trigger this routine from an external service that sends this event name."
              >
                <input
                  id={id + '-event'}
                  className="rk-text"
                  placeholder="Deploy finished"
                  value={draft.event}
                  onChange={(e) => edit({ event: e.target.value })}
                />
              </Field>
            )}
            {draft.cron === null && draft.kind === 'event' && <CopyWebhook />}
          </div>
        </Field>

        <div className="rk-routine-advanced">
          <button
            type="button"
            className="rk-routine-disclosure"
            aria-expanded={advanced}
            aria-controls={id + '-advanced'}
            onClick={() => setAdvanced(!advanced)}
          >
            <ChevronRight size={14} aria-hidden /> Advanced
          </button>
          {advanced && (
            <div id={id + '-advanced'}>
              {recurring && (
                <Field
                  label="Dates"
                  aside="optional"
                  hint={!draft.start && !draft.end && 'Runs until you turn it off.'}
                >
                  <div className="rk-routine-dates">
                    <RoutineDate
                      side="Start"
                      value={draft.start}
                      zone={draft.zone}
                      change={(start) => edit({ start })}
                    />
                    <RoutineDate
                      side="End"
                      value={draft.end}
                      zone={draft.zone}
                      change={(end) => edit({ end })}
                    />
                  </div>
                </Field>
              )}
              {(computers.length > 0 || draft.computer) && (
                <Field label="Computer">
                  <Select
                    label="Computer"
                    block
                    value={draft.computer ?? ''}
                    onChange={(computer) => edit({ computer: computer || null })}
                    options={[
                      { value: '', label: 'Any Computer ' + rink.name + ' can use' },
                      ...(draft.computer && !computers.some((c) => c.id === draft.computer)
                        ? [{ value: draft.computer, label: 'Computer unavailable' }]
                        : []),
                      ...computers.map((c) => ({
                        value: c.id,
                        label: computerName(c, app.state),
                        detail: locations[c.location],
                      })),
                    ]}
                  />
                </Field>
              )}
              <div className="rk-routine-switch">
                <div>
                  <strong>Use a cron expression</strong>
                  <small>For schedules the choices above can’t describe.</small>
                </div>
                <Switch
                  label=""
                  aria-label="Use a cron expression"
                  checked={draft.cron !== null}
                  onChange={(e) =>
                    edit({
                      cron: e.target.checked
                        ? draft.kind === 'time' || draft.kind === 'every'
                          ? writeSchedule(scheduleOf(draft))
                          : '0 9 * * *'
                        : null,
                    })
                  }
                />
              </div>
              {draft.cron !== null && (
                <TextField
                  label="Cron expression"
                  placeholder="0 9 * * 1-5"
                  value={draft.cron}
                  spellCheck={false}
                  onChange={(e) => edit({ cron: e.target.value })}
                />
              )}
            </div>
          )}
        </div>

        <div className="rk-routine-switch">
          <div>
            <strong>Enabled</strong>
            <small>A disabled routine stays saved but does not run.</small>
          </div>
          <Switch
            label=""
            aria-label="Enabled"
            checked={draft.enabled}
            onChange={(e) => edit({ enabled: e.target.checked })}
          />
        </div>
      </form>
      <footer>
        {(changed || error) && (
          <ProfileNotice message={error || 'This routine changed on another device or in chat.'}>
            {changed && (
              <Button
                variant="quiet"
                size="small"
                onClick={() => {
                  const next = open(latest, latest.chat)
                  setBase(latest)
                  setInitial(next)
                  setDraft(next)
                  setError('')
                }}
              >
                Reload latest
              </Button>
            )}
          </ProfileNotice>
        )}
        {leaving ? (
          <>
            <span className="rk-routine-leaving" role="alert">
              Discard your changes?
            </span>
            <Button variant="quiet" onClick={() => setLeaving(false)}>
              Keep editing
            </Button>
            <Button onClick={close}>Discard</Button>
          </>
        ) : (
          <>
            <Button variant="quiet" disabled={saving} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" form={id} disabled={saving}>
              {saving ? 'Saving…' : base ? 'Save routine' : 'Create routine'}
            </Button>
          </>
        )}
      </footer>
    </Dialog>
  )
}
