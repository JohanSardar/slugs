import { useEffect, useState } from 'react'
import { Button } from '@ghoul/ui'
import { ArrowUpRight } from 'lucide-react'
import type { EventRecord, Part, Ref, Run } from '../../../packages/contracts/index.ts'
import { api, describe, useApp } from '../client.ts'
import { Markdown } from '../rich/markdown.tsx'
import { DecisionControl } from './Needs.tsx'
import { describeAction, describeState, FileVersion, Fold, Stamp, useNames } from './shared.tsx'
import { calls, priced, type Priced } from '../spend.ts'

type Call = { call: string; tool: string; state: string }
type Receipt = Call & {
  revision: number
  args: Record<string, unknown>
  started: string
  finished: string | null
  output?: string | null
  outcome?: string
}

type Review = {
  source: string
  reviewer: string
  revision: number
  verdict: 'verified' | 'uncertain' | 'incomplete'
  details: string
  created: string
  evidence: (Call & { artifact?: Part; hash?: string; latest?: number })[]
}
type Trace = {
  reviews: Review[]
  events: EventRecord[]
  changes: { revision: number; instruction: string; message?: string | null }[]
  effects: Receipt[]
}
const verdicts: Record<Review['verdict'], string> = {
  verified: 'Verified',
  uncertain: 'Uncertain',
  incomplete: 'Incomplete',
}

function parseRef(value: unknown): Ref | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { file, version } = value as { file?: unknown; version?: unknown }
  if (typeof file === 'string' && typeof version === 'number') return { file, version }
  return undefined
}

function formatOutput(output: string, names: ReturnType<typeof useNames>) {
  const trimmed = output.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return names.json(JSON.parse(trimmed))
    } catch {
      return names.text(output)
    }
  }
  return names.text(output)
}

function outputRef(output?: string): Ref | undefined {
  if (!output) return undefined
  try {
    return parseRef(JSON.parse(output))
  } catch {
    return undefined
  }
}

function formatUsd(value: number) {
  return String(Number(value.toFixed(6)))
}

function durationText(started: string, finished: string | null) {
  if (!finished) return ''
  const ms = new Date(finished).getTime() - new Date(started).getTime()
  if (!Number.isFinite(ms) || ms < 0) return ''
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`
}

// Keep only observable tool output. Never put prompts or assistant turns in the inspector.
async function readTrace(id: string, signal: AbortSignal): Promise<Trace> {
  return api<Trace>('runs/' + encodeURIComponent(id), 'GET', undefined, signal)
}

function Assessment({ value: v, run }: { value: Review; run: Run }) {
  const { state, open } = useApp()
  const names = useNames()
  const source = state.runs.find((r) => r.id === v.source)
  const reviewing = run.id === v.reviewer
  return (
    <section className="act-review">
      <h3>
        Review · {verdicts[v.verdict] ?? v.verdict}
        <span>Revision {v.revision}</span>
      </h3>
      {source && source.revision > v.revision && (
        <p className="act-unread">
          This review checked revision {v.revision} (current is revision {source.revision}).
        </p>
      )}
      <Markdown body={names.text(v.details)} />
      {v.evidence.map(
        (e) =>
          e.artifact?.type === 'file' && (
            <FileVersion
              key={e.call}
              value={e.artifact}
              latest={e.latest}
              context="checked"
              currentRun={v.source}
            />
          ),
      )}
      <div className="act-bar">
        <button
          type="button"
          className="act-link"
          onClick={() => open('activity', reviewing ? v.source : v.reviewer)}
        >
          {reviewing ? 'Work reviewed' : 'Inspect review'}
          <ArrowUpRight size={13} aria-hidden />
        </button>
        <Stamp value={v.created} />
      </div>
      <Fold
        name={
          <>
            Evidence <span>{v.evidence.length}</span>
          </>
        }
      >
        {v.evidence.map((e) => (
          <div className="act-record" key={e.call}>
            <strong>
              {describeAction(e.tool, undefined, state)} · {describeState(e.state)}
            </strong>
            {e.artifact?.type === 'file' ? (
              <FileVersion value={e.artifact} currentRun={v.source} compact />
            ) : (
              e.artifact && <pre>{names.json(e.artifact)}</pre>
            )}
          </div>
        ))}
        {!v.evidence.length && <p className="act-empty">No recorded actions for this revision.</p>}
      </Fold>
    </section>
  )
}

function Actions({ effects, runId }: { effects: Receipt[]; runId: string }) {
  const { state } = useApp()
  const names = useNames()
  if (!effects.length) return null
  return (
    <Fold
      name={
        <>
          Actions <span>{effects.length}</span>
        </>
      }
    >
      {effects.map((e) => {
        const args = e.args
        const req = args.request as { op?: string; source?: unknown } | undefined
        const op = req?.op
        const label = describeAction(e.tool, args, state, op)
        const elapsed = durationText(e.started, e.finished)
        const argFile = parseRef(args) ?? parseRef(args.base) ?? parseRef(req?.source)
        const savedFile = e.tool === 'save_file' ? outputRef(e.output ?? undefined) : undefined
        const fileRef = savedFile ?? argFile
        const status = describeState(e.outcome ?? e.state)
        return (
          <Fold
            key={e.revision + '/' + e.call}
            name={
              <>
                <span className="act-action-label" title={`${label} · ${status}`}>
                  {label}
                </span>
                <span className="act-action-meta">
                  <span>{status}</span>
                  <span>·</span>
                  <Stamp value={e.finished ?? e.started} />
                </span>
              </>
            }
          >
            <div className="act-record">
              <p>
                <small>{[`Revision ${e.revision}`, elapsed].filter(Boolean).join(' · ')}</small>
              </p>
              {(e.state === 'sending' || e.outcome === 'unknown') && (
                <p>Outcome unconfirmed. Check before repeating this action.</p>
              )}
              {fileRef && (
                <FileVersion
                  value={fileRef}
                  context={savedFile ? 'saved' : undefined}
                  currentRun={runId}
                />
              )}
              <strong>Input</strong>
              <pre>{names.json(args)}</pre>
              {e.output && (
                <>
                  <strong>
                    {e.state === 'delivered' && e.outcome === 'delivered' ? 'Answer' : 'Output'}
                  </strong>
                  <pre>{formatOutput(e.output, names)}</pre>
                </>
              )}
            </div>
          </Fold>
        )
      })}
    </Fold>
  )
}

type Usage = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  totalTokens: number
}

const eventLabels: Record<string, string> = {
  'run.queued': 'Work queued',
  'run.started': 'Work started',
  'run.recovered': 'Worker recovered',
  'run.paused': 'Work paused',
  'run.waiting': 'Waiting for input',
  'run.steered': 'Work redirected',
  'run.updated': 'Correction loaded',
  'run.checking': 'Review started',
  'run.done': 'Work finished',
  'run.stopped': 'Work stopped',
  'run.failed': 'Work failed',
  'run.progress': 'Progress update',
  'context.ready': 'Context prepared',
  'model.started': 'Model request started',
  'model.firstText': 'First text received',
  'model.finished': 'Model response received',
  'model.unavailable': 'Model unavailable',
  'model.selected': 'Model chosen automatically',
  'tool.started': 'Action started',
  'tool.settled': 'Action finished',
  'tool.error': 'Action failed',
  'tool.late': 'Late action result recorded',
  'decision.requested': 'Input requested',
  'decision.resolved': 'Input answered',
  'decision.superseded': 'Request superseded',
  'review.recorded': 'Review recorded',
  'message.created': 'Message recorded',
  'memory.saved': 'Saved to memory',
  'memory.removed': 'Removed from memory',
  'routine.fired': 'Routine triggered',
  'notice.created': 'Notice created',
  'transcript.user': 'Prompt recorded',
  'transcript.assistant': 'Reply recorded',
  'transcript.toolResult': 'Action result recorded',
  file: 'File saved',
}

const summaryLabels: Record<string, string> = {
  'model.started': 'History summary requested',
  'model.finished': 'History summary request ended',
}

const choiceLabels: Record<string, string> = {
  'model.started': 'Model choice requested',
  'model.finished': 'Model choice request ended',
}

// Worded as in each Rink's Usage, so one run's calls sum to the same categories.
const costLabels: Record<Priced, string> = {
  billed: 'Billed cost',
  estimated: 'Estimated cost',
  unpriced: 'Not priced',
  unreported: 'No usage reported',
}

function UsageSummary({ events }: { events: EventRecord[] }) {
  const finishes = events.filter((e) => e.kind === 'model.finished')
  if (!finishes.length) return null
  const models = [
    ...new Set(
      finishes
        .map((e) => [e.data.provider, e.data.actual ?? e.data.model].filter(Boolean).join(' · '))
        .filter(Boolean),
    ),
  ]
  let totalTokens = 0
  let input = 0
  let output = 0
  let cacheRead = 0
  let cacheWrite = 0
  let hasUsage = false
  let hasCache = false
  let totalMs = 0
  let hasMs = false
  const costs = { billed: [0, 0], estimated: [0, 0], unpriced: [0, 0], unreported: [0, 0] }
  for (const e of finishes) {
    const p = priced(e.data.usage)
    costs[p.kind][0]++
    costs[p.kind][1] += p.cost ?? 0
    const u = e.data.usage as Usage | undefined
    if (u) {
      hasUsage = true
      totalTokens += u.totalTokens ?? 0
      input += u.input ?? 0
      output += u.output ?? 0
      if (u.cacheRead != null || u.cacheWrite != null) {
        hasCache = true
        cacheRead += u.cacheRead ?? 0
        cacheWrite += u.cacheWrite ?? 0
      }
    }
    if (typeof e.data.ms === 'number') {
      hasMs = true
      totalMs += e.data.ms
    }
  }
  return (
    <dl className="act-usage">
      {models.length > 0 && (
        <div>
          <dt>Model</dt>
          <dd>{models.join(', ')}</dd>
        </div>
      )}
      {hasUsage && (
        <div>
          <dt>Tokens</dt>
          <dd>
            <strong>{totalTokens.toLocaleString()}</strong> ({input.toLocaleString()} in ·{' '}
            {output.toLocaleString()} out)
          </dd>
        </div>
      )}
      {hasCache && (
        <div>
          <dt>Cache</dt>
          <dd>
            {cacheRead.toLocaleString()} read · {cacheWrite.toLocaleString()} written
          </dd>
        </div>
      )}
      {hasMs && (
        <div>
          <dt>Model time</dt>
          <dd>
            {totalMs.toLocaleString()} ms ({calls(finishes.length)})
          </dd>
        </div>
      )}
      {(Object.keys(costs) as Priced[]).map((kind) => {
        const [calls, cost] = costs[kind]
        return (
          calls > 0 && (
            <div key={kind}>
              <dt>{costLabels[kind]}</dt>
              <dd>
                {kind === 'billed' || kind === 'estimated' ? `USD ${formatUsd(cost)} · ` : ''}
                {calls.toLocaleString()} {calls === 1 ? 'call' : 'calls'}
              </dd>
            </div>
          )
        )
      })}
    </dl>
  )
}

function EventLog({ events }: { events: EventRecord[] }) {
  const { state } = useApp()
  return (
    <>
      <UsageSummary events={events} />
      <ol className="act-log">
        {events.map(({ seq, created, kind, data }) => {
          const u = kind === 'model.finished' ? (data.usage as Usage | undefined) : undefined
          const p = kind === 'model.finished' ? priced(data.usage) : undefined
          const meta = [
            data.provider,
            data.actual ?? data.model,
            data.effort,
            typeof data.tool === 'string' && describeAction(data.tool, undefined, state),
            data.stop,
            typeof data.status === 'number' && 'HTTP ' + data.status,
            typeof data.ms === 'number' && Math.round(data.ms).toLocaleString() + ' ms',
            typeof data.revision === 'number' && 'Revision ' + data.revision,
          ].filter(Boolean)
          const heading =
            kind === 'run.waiting' && typeof data.progress === 'string'
              ? data.progress
              : data.phase === 'compaction'
                ? summaryLabels[kind]
                : data.phase === 'selection'
                  ? choiceLabels[kind]
                  : kind === 'model.selected' && typeof data.error === 'string'
                    ? 'Automatic model choice failed'
                    : eventLabels[kind]
          return (
            <li key={seq}>
              <Stamp value={created} log />
              <div>
                <strong>{heading ?? 'Event recorded'}</strong>
                {meta.length > 0 && <p>{meta.join(' · ')}</p>}
                {kind === 'model.selected' && typeof (data.error ?? data.reason) === 'string' && (
                  <p>
                    {typeof data.error === 'string'
                      ? data.error + ' Used the primary model.'
                      : String(data.reason)}
                  </p>
                )}
                {u && (
                  <>
                    {typeof u.totalTokens === 'number' && (
                      <strong>{u.totalTokens.toLocaleString()} tokens</strong>
                    )}
                    <p>
                      {u.input?.toLocaleString() ?? '—'} in · {u.output?.toLocaleString() ?? '—'}{' '}
                      out
                    </p>
                    {(u.cacheRead != null || u.cacheWrite != null) && (
                      <p>
                        Cache · {u.cacheRead?.toLocaleString() ?? '—'} read ·{' '}
                        {u.cacheWrite?.toLocaleString() ?? '—'} written
                      </p>
                    )}
                  </>
                )}
                {p && (
                  <p>
                    {costLabels[p.kind]}
                    {p.cost !== undefined && ' · USD ' + formatUsd(p.cost)}
                  </p>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      {!events.length && <p className="act-empty">No events recorded.</p>}
    </>
  )
}

const steps: Record<string, string> = {
  'run.queued': 'Queued',
  'run.started': 'Started',
  'run.recovered': 'Worker recovered',
  'run.paused': 'Paused',
  'run.waiting': 'Waiting for input',
  'run.steered': 'Redirected',
  'run.checking': 'Reviewing result',
  'run.done': 'Finished',
  'run.stopped': 'Stopped',
  'run.failed': 'Failed',
  'decision.requested': 'Input requested',
  'review.recorded': 'Review recorded',
  'memory.saved': 'Saved to memory',
  'routine.fired': 'Routine triggered',
}

function History({ trace, run }: { trace: Trace; run: Run }) {
  const { state, goChat } = useApp()
  const lastState = trace.events.findLast((e) => e.kind.startsWith('run.'))
  const last = trace.events.findLast((e) => e.kind === 'run.progress')
  const items = trace.events.flatMap((e) => {
    if (e === last && run.progress === e.data.update) return []
    if (e === lastState && e.kind === 'run.' + run.state && trace.events.length > 1) return []
    const change =
      e.kind === 'run.steered'
        ? trace.changes.find((c) => c.revision === e.data.revision)
        : undefined
    const decision =
      e.kind === 'decision.resolved' || e.kind === 'decision.superseded'
        ? state.decisions.find((d) => d.id === e.data.decision && d.resolved)
        : undefined
    const message =
      e.kind === 'message.created' ? state.messages.find((m) => m.id === e.data.message) : undefined
    const fileRef = e.kind === 'file' ? parseRef(e.data) : undefined
    const update =
      e.kind === 'run.progress' && typeof e.data.update === 'string' ? e.data.update : ''
    let step =
      e.kind === 'run.waiting' && typeof e.data.progress === 'string'
        ? e.data.progress
        : steps[e.kind]
    if (e.kind === 'decision.requested')
      step = e.data.kind === 'approval' ? 'Approval requested' : 'Question asked'
    if (e.kind === 'review.recorded' && typeof e.data.verdict === 'string')
      step = `Review recorded · ${verdicts[e.data.verdict as Review['verdict']] ?? e.data.verdict}`
    if (e.kind === 'model.unavailable')
      step =
        typeof e.data.model === 'string'
          ? `Model unavailable · ${e.data.model}`
          : 'Model unavailable'
    if (e.kind === 'model.selected')
      step =
        typeof e.data.model === 'string'
          ? `Model chosen · ${e.data.model}`
          : 'Automatic model choice failed · used the primary model'
    if (e.kind === 'tool.error')
      step =
        typeof e.data.tool === 'string'
          ? `Action failed · ${describeAction(e.data.tool, undefined, state)}`
          : 'Action failed'
    if (!step && !decision && !message && !update && !fileRef) return []
    return [
      <li key={e.seq}>
        <Stamp value={e.created} log />
        <div>
          {update ||
            step ||
            (fileRef && 'Saved file') ||
            (message && (message.role === 'user' ? 'Message sent' : 'Reply posted'))}
          {change && <p>{change.instruction}</p>}
          {fileRef && <FileVersion value={fileRef} context="saved" currentRun={run.id} compact />}
          {decision && <DecisionControl compact decision={decision} />}
          {message && (
            <button
              type="button"
              className="act-link"
              onClick={() => goChat(message.chat, message.id)}
            >
              {message.role === 'user' ? 'View instruction' : 'View reply'}
              <ArrowUpRight size={13} aria-hidden />
            </button>
          )}
        </div>
      </li>,
    ]
  })
  if (!items.length) return <p className="act-empty">No earlier steps recorded.</p>
  return <ol className="act-log">{items}</ol>
}

export function Journal({ run, children }: { run: Run; children: React.ReactNode }) {
  const { state } = useApp()
  const [trace, set] = useState<Trace>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    readTrace(run.id, request.signal)
      .then((value) => {
        if (!request.signal.aborted) {
          set(value)
          fail('')
        }
      })
      .catch((e) => {
        if (!request.signal.aborted) fail(describe(e))
      })
    return () => request.abort()
  }, [run.id, state.cursor, attempt])
  const files = state.files.filter((f) => f.run === run.id)
  const reviews = trace?.reviews ?? []
  const current = trace?.changes.find((c) => c.revision === run.revision)
  const correction = current?.message && state.messages.find((m) => m.id === current.message)
  const unreviewedFiles = files.filter(
    (f) =>
      !reviews.some((v) =>
        v.evidence.some(
          (e) =>
            e.artifact?.type === 'file' &&
            e.artifact.file === f.file &&
            e.artifact.version === f.version,
        ),
      ),
  )
  return (
    <>
      {error && (
        <div role="alert">
          {error}{' '}
          <Button
            size="small"
            variant="quiet"
            onClick={() => {
              fail('')
              retry((n) => n + 1)
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {!error && !trace && <p role="status">Loading history…</p>}
      {current && (
        <div className="act-change">
          <small>
            Revision {current.revision}
            {(run.consumed ?? 0) >= current.revision
              ? ' · In context'
              : run.state === 'stopped'
                ? ' · Stopped before pickup'
                : run.state === 'failed'
                  ? ' · Not picked up'
                  : ' · Queued'}
          </small>
          {current.instruction && <p>{current.instruction}</p>}
          {correction &&
            correction.parts.map((p, i) =>
              p.type === 'file' ? (
                <FileVersion key={i} value={p} currentRun={run.id} compact />
              ) : p.type === 'quote' ? (
                <p key={i}>“{p.text}”</p>
              ) : null,
            )}
        </div>
      )}
      {reviews
        .slice()
        .reverse()
        .map((v) => (
          <Assessment key={v.reviewer} value={v} run={run} />
        ))}
      {unreviewedFiles.length > 0 && (
        <div className="act-files">
          {unreviewedFiles.map((f) => (
            <div key={f.file + ':' + f.version}>
              {f.revision !== run.revision && <small>Revision {f.revision}</small>}
              <FileVersion value={f} context="saved" currentRun={run.id} />
            </div>
          ))}
        </div>
      )}
      {children}
      {trace && (
        <>
          <Actions effects={trace.effects} runId={run.id} />
          <Fold name="History">
            <History trace={trace} run={run} />
          </Fold>
          <Fold name="Model usage & log">
            <EventLog events={trace.events} />
          </Fold>
        </>
      )}
    </>
  )
}
