import { useReadingPlace } from './activity/place.ts'
import { rinkName } from './profile/types.ts'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button, IconButton } from '@ghoul/ui'
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleAlert,
  Maximize2,
  Minimize2,
  Pause,
  Square,
  X,
} from 'lucide-react'
import type {
  EventRecord,
  InstanceState,
  Rink,
  Run,
  RunAction,
} from '../../packages/contracts/index.ts'
import { harnessName, type Harness } from '../../packages/contracts/harnesses.ts'
import { api, describe, useApp } from './client.ts'
import {
  progress,
  relatedQuestions,
  reviewFor,
  running,
  usePartial,
  verbs,
  workState,
} from './instance.ts'
import { Composer } from './Composer.tsx'
import { Mark } from './Mark.tsx'
import { Answer } from './Message.tsx'
import './activity/crew.css'
import { activeStep } from './activity/actions.ts'
import { DecisionControl } from './activity/index.tsx'
import { ReviewTool, RunTools } from './activity/RunTools.tsx'
import {
  chatLabel,
  describeAction,
  describeState,
  FileVersion,
  focusNext,
  Fold,
  HelperIcon,
  kindLabels,
  runSelector,
  runTitle,
  Stamp,
  useRefocus,
  useSubmit,
  workIcons,
} from './activity/shared.tsx'

/** Work that reports through its Rink instead of writing in the conversation itself. */
export const inBackground = (r: Run) => r.kind === 'helper' || r.kind === 'check'
const busy = (r: Run, state: InstanceState) =>
  ['running', 'checking', 'queued'].includes(workState(r, state))

/** Where the work is happening, for an open call that names an account, Computer or assistant. */
function place(r: Run, state: InstanceState) {
  const op = r.operations?.findLast((o) => ['use', 'computer', 'harness'].includes(o.tool))
  if (!op) return
  if (op.tool === 'harness' && op.op && Object.hasOwn(harnessName, op.op))
    return 'Working in ' + harnessName[op.op as Harness]
  const name = [...state.connections, ...state.computers, ...state.machines].find(
    (c) => c.id === op.account,
  )?.name
  return name && (op.tool === 'computer' ? 'Working on ' : 'Using ') + name
}

/**
 * What this work is doing now, in the Rink's own words when it gave an update.
 * Undefined means there is nothing newer than its title. Raw calls stay in the run view.
 */
export function liveLine(r: Run, state: InstanceState): string | undefined {
  if (r.routing) return progress(r, state)
  const review = reviewFor(r, state)
  if (review)
    return review.state === 'running'
      ? review.progress && review.progress !== r.title
        ? review.progress
        : 'Checking the result'
      : progress(r, state)
  if (r.state === 'waiting')
    return state.decisions.some((d) => d.run === r.id && !d.resolved && d.kind === 'approval')
      ? 'Waiting for approval'
      : verbs.waiting
  if (r.state !== 'running') return verbs[r.state]
  // The initial helper progress field is seeded with its title.
  if (r.progress && r.progress !== r.title) return r.progress
  const where = place(r, state) ?? activeStep(r)
  if (where) return where
  if (r.partial) return inBackground(r) ? 'Writing it up' : 'Writing a reply'
  if (r.kind === 'chat') return 'Thinking'
  if (r.kind === 'check') return 'Reviewing the result'
  return undefined
}

/** Keep the live text mounted as progress updates arrive. */
export function LiveText({ text, live }: { text: string; live: boolean }) {
  return (
    <span className="rk-live-text" data-live={live || undefined}>
      {text}
    </span>
  )
}

/** A job's name with its latest update below. Before the first update the name is the live line. */
export function WorkLine({ run }: { run: Run }) {
  const { state } = useApp()
  const line = liveLine(run, state) ?? (run.kind === 'helper' ? verbs[run.state] : undefined)
  const live = busy(run, state)
  return (
    <span className="rk-work-line">
      {line ? (
        <>
          <span>{run.title}</span>
          <small>
            <LiveText text={line} live={live} />
          </small>
        </>
      ) : (
        <LiveText text={run.title} live={live} />
      )}
    </span>
  )
}

export function WorkIcon({ run, size = 15 }: { run: Run; size?: number }) {
  const { state } = useApp()
  const status = workState(run, state)
  const Icon =
    status === 'paused'
      ? Pause
      : status === 'done'
        ? Check
        : status === 'failed'
          ? CircleAlert
          : status === 'stopped'
            ? Square
            : undefined
  if (run.kind === 'helper') return <HelperIcon run={run} size={size} icon={Icon} />
  const Glyph = Icon ?? workIcons[run.kind]
  return <Glyph size={size} aria-hidden />
}

function summary(rows: Run[], state: InstanceState) {
  const noun = rows.every((r) => r.kind === 'helper') ? 'Helper' : 'job'
  if (rows.length === 1) {
    const row = rows[0]
    return liveLine(row, state) ?? row.title
  }
  const states = rows.map((r) => workState(r, state))
  const count = (status: Run['state']) => states.filter((s) => s === status).length
  const done = count('done')
  const label = rows.length + ' ' + noun + 's'
  if (count('running') === rows.length) return label + ' working'
  if (count('queued') === rows.length) return label + ' queued'
  return [
    done ? done + ' of ' + label + ' done' : label,
    ...(['checking', 'paused', 'waiting', 'failed', 'stopped', 'queued'] as const)
      .filter((s) => count(s))
      .map((s) => count(s) + ' ' + (s === 'checking' ? 'in review' : verbs[s].toLowerCase())),
  ].join(' · ')
}

/** Keep live Helpers in view. Completed work stays in the count and Activity history. */
export function Crew({ runs, rink, led }: { runs: Run[]; rink: Rink; led: boolean }) {
  const { state, open } = useApp()
  const parents = new Set(runs.map((r) => r.parent).filter(Boolean))
  const rows = state.runs.filter(
    (r) =>
      runs.some((own) => own.id === r.id) ||
      (r.kind === 'helper' &&
        r.rink === rink.id &&
        r.chat === runs[0].chat &&
        parents.has(r.parent)),
  )
  const go = (id?: string) => open('rink', rink.id + '/activity' + (id ? '/' + id : ''))
  const label = summary(rows, state)
  const single = rows.length === 1 ? rows[0] : undefined
  return (
    <div className="rk-live rk-crew" data-face={rink.mark % 5}>
      <div
        className="rk-live-step"
        role="group"
        aria-label={rinkName(rink, state.rinks) + '’s background work'}
      >
        <button
          type="button"
          className="rk-progress"
          title={single && single.title !== label ? single.title + ' · ' + label : label}
          onClick={() => go(single?.id)}
        >
          {!led && (
            <Mark rink={rink} size={22} decorative working={rows.some((r) => busy(r, state))} />
          )}
          {single && <WorkIcon run={single} size={18} />}
          <span role="status">{label}</span>
          <ChevronRight size={13} aria-hidden />
        </button>
        {!single && (
          <div className="rk-helper-links">
            {rows.filter(running).map((run) => {
              const text = [run.title, liveLine(run, state) ?? verbs[run.state]].join(' · ')
              return (
                <button
                  key={run.id}
                  type="button"
                  aria-label={text}
                  title={text}
                  onClick={() => go(run.id)}
                >
                  <WorkIcon run={run} size={18} />
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

/** Elapsed time between two recorded moments. */
export function elapsed(from: string, to: string) {
  const s = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 1000))
  if (s < 60) return s + 's'
  if (s < 3600) return Math.floor(s / 60) + 'm ' + (s % 60) + 's'
  return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm'
}

type Trace = {
  events: EventRecord[]
  changes: { revision: number; instruction: string }[]
  reviews: { source: string; reviewer: string; revision: number; details: string }[]
  effects: {
    revision: number
    call: string
    tool: string
    args: Record<string, unknown>
    state: string
    outcome?: string
    started: string
    finished: string | null
  }[]
}
const verdicts: Record<string, string> = {
  verified: 'Checked and verified',
  uncertain: 'Checked, with open questions',
  incomplete: 'The check found missing work',
}

function steps(run: Run, trace: Trace, state: InstanceState): [EventRecord, ReactNode][] {
  // The live line already shows the newest update.
  const newest =
    run.state === 'running' && trace.events.findLast((e) => e.kind === 'run.progress')?.seq
  const pause = trace.events.findLast((e) => e.kind === 'run.paused')?.seq
  return trace.events.flatMap((e): [EventRecord, ReactNode][] => {
    const text = (key: string) => (typeof e.data[key] === 'string' ? (e.data[key] as string) : '')
    switch (e.kind) {
      case 'run.progress':
        return !text('update') || (e.seq === newest && text('update') === run.progress)
          ? []
          : [[e, text('update')]]
      case 'run.paused':
        return run.state === 'paused' && e.seq === pause ? [] : [[e, 'Paused']]
      case 'run.steered': {
        const change = trace.changes.find((c) => c.revision === e.data.revision)
        return [[e, change?.instruction ? 'Redirected: ' + change.instruction : 'Redirected']]
      }
      case 'decision.requested':
        return [[e, text('kind') === 'approval' ? 'Asked for approval' : 'Asked a question']]
      case 'decision.resolved': {
        const decision = state.decisions.find((d) => d.id === e.data.decision)
        if (decision?.kind === 'approval')
          return [[e, decision.answer === 'approve' ? 'You approved it' : 'You declined it']]
        return [[e, decision?.answer ? 'Got an answer: ' + decision.answer : 'Got an answer']]
      }
      case 'review.recorded': {
        const details = trace.reviews.findLast(
          (r) => r.source === run.id && r.revision === e.data.revision,
        )?.details
        return [
          [
            e,
            <>
              {verdicts[text('verdict')] ?? 'Checked'}
              {details && <small>{details}</small>}
            </>,
          ],
        ]
      }
      case 'file': {
        const { file, version } = e.data
        return typeof file === 'string' && typeof version === 'number'
          ? [[e, <FileVersion value={{ file, version }} currentRun={run.id} compact />]]
          : []
      }
      default:
        return []
    }
  })
}

/** One job, live: what it has done, what it is doing now and what it produced. */
export function RunView({
  run,
  status,
  detached,
  expanded,
  toggle,
}: {
  run: Run
  status?: ReactNode
  detached: boolean
  expanded: boolean
  toggle?: () => void
}) {
  const { state, active, open, close, goChat } = useApp()
  const { send, busy: sending, error } = useSubmit()
  const [trace, setTrace] = useState<Trace>()
  const reading = useReadingPlace(
    state.device + '/' + run.id + '/' + run.revision,
    run.kind !== 'check' || !!trace,
  )
  const [failure, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [editing, edit] = useState(false)
  const back = useRef<HTMLButtonElement>(null)
  const redirect = useRef<HTMLButtonElement>(null)
  const live = running(run)
  useEffect(() => {
    const request = new AbortController()
    api<Trace>('runs/' + encodeURIComponent(run.id), 'GET', undefined, request.signal)
      .then((value) => {
        if (request.signal.aborted) return
        setTrace(value)
        fail('')
      })
      .catch((e) => {
        if (!request.signal.aborted) fail(describe(e))
      })
    return () => request.abort()
  }, [run.id, state.cursor, attempt])
  useRefocus()
  useLayoutEffect(() => {
    if (document.activeElement === document.body) back.current?.focus({ preventScroll: true })
  }, [])
  const rink = state.rinks.find((r) => r.id === run.rink)
  const chat = state.chats.find((c) => c.id === run.chat)
  const computer = state.computers.find((c) => run.operations?.some((op) => op.account === c.id))
  const go = (id: string) => open('rink', run.rink + '/activity/' + id)
  const title = runTitle(run, state)
  const history = trace ? steps(run, trace, state) : []
  const line = liveLine(run, state)
  const now = live
    ? (line ?? verbs[run.state])
    : [
        verbs[run.state],
        run.state === 'failed' && run.error,
        run.state === 'done' && elapsed(run.created, run.updated),
        run.verdict && verdicts[run.verdict],
      ]
        .filter(Boolean)
        .join(' · ')
  const questions = [
    ...state.decisions.filter((d) => d.run === run.id && !d.resolved),
    ...relatedQuestions(run, state),
  ]
  const partial = usePartial(run)
  const output = run.kind === 'check' ? '' : run.result || (live ? partial : '')
  const review = run.kind === 'check' && trace?.reviews.find((r) => r.reviewer === run.id)
  function closeRedirect() {
    edit(false)
    requestAnimationFrame(() => redirect.current?.focus())
  }
  return (
    <aside className="rk-inspector rk-run" aria-label={title}>
      <div className="rk-bar">
        <Button
          ref={back}
          data-act-back
          variant="quiet"
          size="small"
          title={'All of ' + (rink?.name ?? 'this Rink') + '’s work'}
          onClick={() => {
            focusNext(
              '.rk-rink button' + runSelector(run.id) + (live ? '' : ', [data-activity-history]'),
            )
            open('rink', run.rink + '/activity')
          }}
        >
          <ArrowLeft size={15} aria-hidden />
          Back
        </Button>
        <div className="rk-spacer" />
        {toggle && (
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
        {!detached && (
          <IconButton
            variant="quiet"
            size="small"
            label="Close panel"
            title="Close panel"
            onClick={close}
          >
            <X size={16} />
          </IconButton>
        )}
      </div>
      {status}
      <div ref={reading} className="rk-inspector-body rk-activity">
        <header className="rk-run-title">
          <h2 dir="auto">{title}</h2>
          <p>
            {run.kind === 'helper' ? (
              <HelperIcon run={run} size={17} />
            ) : (
              rink && <Mark rink={rink} size={15} decorative />
            )}
            <span>
              {run.kind === 'helper' && rink
                ? rinkName(rink, state.rinks) + '’s Helper'
                : [rink && rinkName(rink, state.rinks), kindLabels[run.kind]]
                    .filter(Boolean)
                    .join(' · ')}
              {' · started '}
              <Stamp value={run.created} />
            </span>
          </p>
        </header>
        {(live || run.state === 'failed') && (
          <RunTools
            run={run}
            busy={sending}
            change={(action: RunAction) =>
              void send('runs/' + encodeURIComponent(run.id), { action })
            }
            editing={editing}
            redirect={redirect}
            onRedirect={() => edit(true)}
            computer={computer && (() => open('computers', computer.id))}
          >
            <ReviewTool run={run} go={go} />
          </RunTools>
        )}
        {editing && chat && rink && (
          <Composer
            chat={chat}
            rink={rink}
            correction={{ run, close: closeRedirect }}
            onSent={closeRedirect}
          />
        )}
        {error}
        <ol className="rk-run-steps" aria-label="Progress">
          <li className="rk-run-now" data-state={workState(run, state)}>
            {live && rink ? (
              <Mark
                rink={rink}
                size={18}
                decorative
                working={['running', 'checking'].includes(workState(run, state))}
              />
            ) : (
              <WorkIcon run={run} size={15} />
            )}
            <div role="status" dir="auto">
              <LiveText text={now} live={live && busy(run, state)} />
            </div>
          </li>
        </ol>
        {failure && (
          <p role="alert">
            {failure}{' '}
            <Button size="small" variant="quiet" onClick={() => retry((n) => n + 1)}>
              Try again
            </Button>
          </p>
        )}
        {questions.map((d) => (
          <DecisionControl key={d.id} compact decision={d} />
        ))}
        {(output || review) && (
          <section className="rk-run-output" aria-label={live ? 'Draft' : 'Result'}>
            <Answer body={review ? review.details : output} />
          </section>
        )}
        {history.length > 0 && (
          <Fold
            name={
              <>
                History <span>{history.length}</span>
              </>
            }
          >
            <ol className="rk-run-steps">
              {history.map(([e, content]) => (
                <li key={e.seq}>
                  <Check size={14} aria-hidden />
                  <div dir="auto">{content}</div>
                  <Stamp value={e.created} />
                </li>
              ))}
            </ol>
          </Fold>
        )}
        {!!trace?.effects.length && (
          <Fold
            name={
              <>
                Tool calls <span>{trace.effects.length}</span>
              </>
            }
          >
            <ol className="rk-run-calls">
              {trace.effects.map((e) => {
                const request = e.args.request as { op?: string } | undefined
                return (
                  <li key={e.revision + '/' + e.call}>
                    <span>{describeAction(e.tool, e.args, state, request?.op)}</span>
                    <small>{describeState(e.outcome ?? e.state)}</small>
                  </li>
                )
              })}
            </ol>
          </Fold>
        )}
        <footer className="rk-run-links">
          <button type="button" className="act-link" onClick={() => open('activity', run.id)}>
            Full record
            <ArrowUpRight size={13} aria-hidden />
          </button>
          {chat && chat.id !== active.id && (
            <button
              type="button"
              className="act-link"
              onClick={() => goChat(chat.id, run.origin ?? undefined)}
            >
              Go to {chatLabel(chat.id, run.rink, state)}
              <ArrowUpRight size={13} aria-hidden />
            </button>
          )}
        </footer>
      </div>
    </aside>
  )
}
