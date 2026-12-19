import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@ghoul/ui'
import { ChevronRight, Download } from 'lucide-react'
import type {
  Cause,
  CauseKind,
  ModelStats,
  Slice,
  Spend,
  Summary,
  ToolStats,
} from '../../../packages/diagnostics/index.ts'
import type { Run } from '../../../packages/contracts/index.ts'
import { api, describe, useApp } from '../client.ts'
import { Disclosure } from '../ghoul/index.ts'
import { Mark } from '../Mark.tsx'
import { kindLabels, runContext, runTitle, Stamp } from '../activity/shared.tsx'
import { calls, cost, costNote, duration, money, n } from '../spend.ts'
import './diagnostics.css'

const causeLabels: Record<CauseKind, string> = {
  'run.failed': 'Run failed',
  'model.error': 'Model call returned an error',
  'model.aborted': 'Model call aborted',
  'model.length': 'Model reached its output limit',
  'model.unavailable': 'Model could not be opened',
  'model.unfinished': 'Model call ended without a saved result',
  'tool.error': 'Tool returned an error',
  'tool.late': 'Tool result arrived after the run moved on',
  'tool.unfinished': 'Tool call has no result',
  'run.recovered': 'Run resumed after its worker stopped',
  'run.retried': 'Run retried after failing',
  'model.fallback': 'Run used more than one model',
  'model.unchosen': 'Automatic model choice used the primary model',
  'context.overflow': 'Context rebuilt after overflowing',
}
const stopLabels: Record<string, string> = {
  stop: 'finished',
  toolUse: 'tool use',
  error: 'error',
  aborted: 'aborted',
  length: 'output limit',
}
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })

const failed = (stops: Record<string, number>) =>
  (stops.error ?? 0) + (stops.aborted ?? 0) + (stops.length ?? 0)

function Count({ value, alert }: { value: number; alert?: boolean }) {
  return <span data-alert={(alert && value > 0) || undefined}>{n(value)}</span>
}

function Table({ label, head, children }: { label: string; head: string[]; children: ReactNode }) {
  return (
    <div className="dg-scroll" role="region" aria-label={label} tabIndex={0}>
      <table className="dg-table">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" data-numeric={i > 0 || undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

function Overview({ totals }: { totals: Summary['totals'] }) {
  const stops = Object.entries(totals.stops)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${n(v)} ${stopLabels[k] ?? k}`)
  const runs = Object.entries(totals.runs)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${n(v)} ${k}`)
  const items: [string, ReactNode, string?][] = [
    ['Model calls', n(totals.calls), stops.join(' · ')],
    ['Failed calls', <Count value={failed(totals.stops)} alert />],
    ['Model time', duration(totals.modelMs)],
    ...([
      totals.billed > 0 && ['Billed cost', money(totals.billedCost), calls(totals.billed)],
      totals.estimated > 0 && [
        'Estimated cost',
        money(totals.estimatedCost),
        calls(totals.estimated),
      ],
      totals.unpriced > 0 && ['Not priced', calls(totals.unpriced)],
      totals.unreported > 0 && ['No usage reported', calls(totals.unreported)],
    ].filter(Boolean) as [string, string, string?][]),
    ['Input tokens', n(totals.input)],
    [
      'Output tokens',
      n(totals.output),
      totals.reasoning ? `${n(totals.reasoning)} reasoning` : undefined,
    ],
    ['Cache read', n(totals.cacheRead)],
    ['Cache written', n(totals.cacheWrite)],
    ['Tool calls', n(totals.toolCalls)],
    ['Tool errors', <Count value={totals.toolErrors} alert />],
  ]
  return (
    <section aria-labelledby="dg-overview">
      <h3 id="dg-overview">Overview</h3>
      <dl className="dg-totals">
        {items.map(([label, value, note]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value}
              {note && <small>{note}</small>}
            </dd>
          </div>
        ))}
      </dl>
      {runs.length > 0 && <p className="dg-note">Runs: {runs.join(' · ')}</p>}
      {costNote(totals) && <p className="dg-note">{costNote(totals)}</p>}
    </section>
  )
}

function RunLink({ id, at, times }: { id: string; at: string; times: number }) {
  const { state, open } = useApp()
  const run = state.runs.find((r) => r.id === id) as Run | undefined
  const context = run && runContext(run, state)
  return (
    <li>
      <button type="button" className="dg-run" onClick={() => open('activity', id)}>
        <Mark rink={context?.rink} size={17} decorative />
        <span className="dg-run-title">{run ? runTitle(run, state) : 'Run ' + id.slice(0, 8)}</span>
        <small>
          {[context?.summary, times > 1 ? `${n(times)} times` : ''].filter(Boolean).join(' · ')}
        </small>
        <Stamp value={at} />
        <ChevronRight size={14} aria-hidden />
      </button>
    </li>
  )
}

function Causes({ causes }: { causes: Cause[] }) {
  return (
    <section aria-labelledby="dg-causes">
      <h3 id="dg-causes">Failures, retries and recovery</h3>
      {causes.length ? (
        <ul className="dg-causes">
          {causes.map((c) => (
            <li key={c.kind + '\n' + c.subject}>
              <Disclosure
                className="dg-cause"
                summary={
                  <span className="dg-cause-name">
                    <strong>{causeLabels[c.kind] ?? c.kind}</strong>
                    {c.subject ? (
                      c.kind === 'run.failed' ? (
                        <small>{c.subject}</small>
                      ) : (
                        <code>{c.subject}</code>
                      )
                    ) : (
                      c.kind === 'run.failed' && (
                        <small>Failed before a retry or change. The event keeps no cause.</small>
                      )
                    )}
                  </span>
                }
                trailing={
                  <>
                    <span className="dg-cause-count">{n(c.count)}</span>
                    <Stamp value={c.latest} />
                  </>
                }
              >
                <ul className="dg-runs" aria-label={`Runs for ${causeLabels[c.kind]}`}>
                  {c.runs.map((r) => (
                    <RunLink key={r.run} id={r.run} at={r.at} times={r.count} />
                  ))}
                  {!c.runs.length && (
                    <li className="dg-note">No run is linked to these records.</li>
                  )}
                </ul>
              </Disclosure>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dg-note">No failures, retries or recoveries recorded.</p>
      )}
    </section>
  )
}

function UsageRow({
  of,
  children,
  metrics,
}: {
  of: Spend
  children: ReactNode
  metrics: [string, ReactNode][]
}) {
  const facts: [string, ReactNode][] = [
    ['Calls', n(of.calls)],
    ...metrics,
    ['Input', n(of.input)],
    ['Output', n(of.output)],
    ['Cache read', n(of.cacheRead)],
    ['Cache written', n(of.cacheWrite)],
  ]
  return (
    <li>
      <strong>{children}</strong>
      <div className="dg-cost">
        {cost(of).map((fact) => (
          <span key={fact}>{fact}</span>
        ))}
      </div>
      <dl>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </li>
  )
}

function Models({ models }: { models: ModelStats[] }) {
  const { providers, models: catalog } = useApp()
  const label = (id: string, provider?: string | null) =>
    catalog.find((model) => model.id === id || model.id === provider + '/' + id)?.name ??
    id
      .slice(id.indexOf('/') + 1)
      .replace(/[-_]/g, ' ')
      .replace(/\b\w/g, (letter) => letter.toUpperCase())
      .replace(/^Gpt\b/, 'GPT')
  if (!models.length) return null
  return (
    <section aria-labelledby="dg-models">
      <h3 id="dg-models">Models</h3>
      <ul className="dg-usage">
        {models.map((m) => (
          <UsageRow
            key={[m.provider, m.model, m.actual].join('\n')}
            of={m}
            metrics={[
              ['Failed', <Count value={failed(m.stops)} alert />],
              ['Median', duration(m.medianMs)],
              ['90th pct', duration(m.p90Ms)],
              ['First text', duration(m.medianFirstMs)],
            ]}
          >
            <span>{label(m.actual ?? m.model ?? 'Unknown', m.provider)}</span>
            <small>
              {[
                providers.find((provider) => provider.id === m.provider)?.name ??
                  (m.provider === 'openai-codex'
                    ? 'OpenAI Codex'
                    : m.provider?.replace(/[-_]/g, ' ')),
                m.model && m.actual && m.model !== m.actual && !m.model.endsWith('/' + m.actual)
                  ? label(m.model, m.provider)
                  : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </UsageRow>
        ))}
      </ul>
    </section>
  )
}

function Tools({ tools }: { tools: ToolStats[] }) {
  if (!tools.length) return null
  return (
    <section aria-labelledby="dg-tools">
      <h3 id="dg-tools">Tools</h3>
      <Table
        label="Tools"
        head={['Tool', 'Calls', 'Errors', 'Median', '90th pct', 'Longest', 'Late', 'No result']}
      >
        {tools.map((t) => (
          <tr key={t.tool}>
            <th scope="row">
              <span>{t.tool}</span>
              {t.timed < t.calls && (
                <small>
                  {t.timed ? `${n(t.timed)} of ${n(t.calls)} timed` : 'No saved timing'}
                </small>
              )}
            </th>
            <td>{n(t.calls)}</td>
            <td>
              <Count value={t.errors} alert />
            </td>
            <td>{duration(t.medianMs)}</td>
            <td>{duration(t.p90Ms)}</td>
            <td>{duration(t.maxMs)}</td>
            <td>
              <Count value={t.late} alert />
            </td>
            <td>
              <Count value={t.unfinished} alert />
            </td>
          </tr>
        ))}
      </Table>
    </section>
  )
}

function Usages({
  title,
  rows,
  name,
}: {
  title: string
  rows: Slice[]
  name: (key: string | null) => string
}) {
  if (!rows.length) return null
  return (
    <section aria-label={title}>
      <h4>{title}</h4>
      <ul className="dg-usage">
        {rows.map((r) => (
          <UsageRow key={r.key ?? ''} of={r} metrics={[['Model time', duration(r.modelMs)]]}>
            {name(r.key)}
          </UsageRow>
        ))}
      </ul>
    </section>
  )
}

async function downloadTrace() {
  const response = await fetch('/api/diagnostics/trace', { credentials: 'same-origin' })
  if (!response.ok) throw new Error('Could not prepare the trace. Try again.')
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = `rinkie-trace-${new Date().toISOString().slice(0, 10)}.json`
  link.click()
  URL.revokeObjectURL(url)
}

export function Diagnostics() {
  const { state, toast } = useApp()
  const [data, setData] = useState<Summary>()
  const [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  // Read again whenever work starts, changes state or finishes.
  const changed = state.runs.map((r) => r.id + r.state + r.updated).join()
  useEffect(() => {
    const abort = new AbortController()
    api<Summary>(
      'diagnostics/summary?' + new URLSearchParams({ zone }),
      'GET',
      undefined,
      abort.signal,
    )
      .then((summary) => {
        setData(summary)
        setError(undefined)
      })
      .catch((cause) => {
        if (!abort.signal.aborted) setError(describe(cause))
      })
    return () => abort.abort()
  }, [changed, attempt])
  const rinkName = (key: string | null) =>
    state.rinks.find((r) => r.id === key)?.name ?? 'Unknown Rink'
  return (
    <div className="dg-diagnostics">
      <div className="dg-intro">
        <p>
          Rinkie uses saved records for this report. Nothing is sent anywhere. The trace keeps
          times, counts, IDs and model and tool names, without messages, files, tool inputs,
          results, error text or credentials.
        </p>
        <Button
          variant="quiet"
          size="small"
          disabled={saving}
          onClick={async () => {
            setSaving(true)
            try {
              await downloadTrace()
            } catch (cause) {
              toast(describe(cause))
            } finally {
              setSaving(false)
            }
          }}
        >
          <Download size={14} aria-hidden />
          {saving ? 'Preparing trace…' : 'Download trace'}
        </Button>
      </div>
      {error && (
        <div role="alert" className="dg-error">
          <span>{error}</span>
          <Button variant="quiet" size="small" onClick={() => setAttempt((a) => a + 1)}>
            Try again
          </Button>
        </div>
      )}
      {!data ? (
        !error && <p className="dg-note">Reading diagnostics…</p>
      ) : (
        <>
          <Overview totals={data.totals} />
          <Causes causes={data.causes} />
          <Models models={data.models} />
          <Tools tools={data.tools} />
          {data.totals.calls > 0 && (
            <section aria-labelledby="dg-usage">
              <h3 id="dg-usage">Usage</h3>
              <Usages
                title="By day"
                rows={data.days}
                name={(key) => (key ? day.format(new Date(key + 'T00:00:00Z')) : 'Unknown day')}
              />
              <Usages
                title="By work type"
                rows={data.kinds}
                name={(key) => (key && kindLabels[key as Run['kind']]) || 'Unknown'}
              />
              <Usages title="By Rink" rows={data.rinks} name={rinkName} />
            </section>
          )}
        </>
      )}
    </div>
  )
}
