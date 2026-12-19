import { useEffect, useState } from 'react'
import { Button } from '@ghoul/ui'
import type { RinkUsage, Spend } from '../../../packages/diagnostics/index.ts'
import type { Rink, Run } from '../../../packages/contracts/index.ts'
import { api, describe, useApp } from '../client.ts'
import { kindLabels } from '../activity/shared.tsx'
import { ProfileNotice } from './Feedback.tsx'
import { calls, cost, costNote, duration, money, n } from '../spend.ts'

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })

function Rows({
  title,
  rows,
}: {
  title: string
  rows: (Spend & { label: string; detail?: string[]; key: string })[]
}) {
  if (!rows.length) return null
  return (
    <section className="rk-pr-section" aria-label={title}>
      <h3 className="rk-pr-section-title">{title}</h3>
      <ul className="rk-pr-usage">
        {rows.map((r) => (
          <li key={r.key}>
            <span>{r.label}</span>
            <small>
              {[
                ...(r.detail ?? []),
                calls(r.calls),
                ...cost(r),
                n(r.input) + ' in',
                n(r.output) + ' out',
                r.cacheRead > 0 && n(r.cacheRead) + ' cache read',
                r.cacheWrite > 0 && n(r.cacheWrite) + ' cache written',
              ]
                .filter(Boolean)
                // Wrap between facts, not inside one.
                .map((fact) => (fact as string).replaceAll(' ', '\u00a0'))
                .join(' · ')}
            </small>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function UsageView({ rink }: { rink: Rink }) {
  const { state } = useApp()
  const [data, setData] = useState<RinkUsage>()
  const [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  // Read again when this Rink's work starts, calls a tool, changes state or finishes.
  const changed = state.runs
    .filter((r) => r.rink === rink.id)
    .map((r) => [r.id, r.state, r.updated, r.revision, r.operations?.length].join(':'))
    .join()
  useEffect(() => {
    const abort = new AbortController()
    api<RinkUsage>(
      'diagnostics/usage?' + new URLSearchParams({ rink: rink.id, zone }),
      'GET',
      undefined,
      abort.signal,
    )
      .then((usage) => {
        setData(usage)
        setError(undefined)
      })
      .catch((cause) => {
        if (!abort.signal.aborted) setError(describe(cause))
      })
    return () => abort.abort()
  }, [rink.id, changed, attempt])

  const t = data?.totals
  const facts = t
    ? (
        [
          ['Model calls', n(t.calls)],
          ['Billed cost', t.billed > 0 && `${money(t.billedCost)} · ${calls(t.billed)}`],
          [
            'Estimated cost',
            t.estimated > 0 && `${money(t.estimatedCost)} · ${calls(t.estimated)}`,
          ],
          ['Not priced', t.unpriced > 0 && calls(t.unpriced)],
          ['No usage reported', t.unreported > 0 && calls(t.unreported)],
          ['Input tokens', n(t.input)],
          ['Output tokens', n(t.output) + (t.reasoning ? ` (${n(t.reasoning)} reasoning)` : '')],
          ['Cache read', n(t.cacheRead)],
          ['Cache written', n(t.cacheWrite)],
          ['Model time', duration(t.modelMs)],
        ] as [string, string | false][]
      ).filter(([, value]) => value)
    : []
  return (
    <>
      <p className="rk-pr-hint">
        Each model call this Rink made, including its Helpers, Reviews, Routines and work for peer
        Rinks. Read from this Instance’s saved records.
      </p>
      {error && (
        <ProfileNotice message={error}>
          <Button variant="quiet" size="small" onClick={() => setAttempt((a) => a + 1)}>
            Try again
          </Button>
        </ProfileNotice>
      )}
      {!data ? (
        !error && (
          <p className="rk-pr-hint" role="status">
            Reading usage…
          </p>
        )
      ) : !t?.calls ? (
        <p className="rk-pr-hint">No model calls recorded for {rink.name} yet.</p>
      ) : (
        <>
          <section className="rk-pr-section" aria-label="Total">
            <h3 className="rk-pr-section-title">Total</h3>
            <div>
              {facts.map(([key, value]) => (
                <div className="rk-pr-kv" key={key}>
                  <span className="rk-pr-kv-key">{key}</span>
                  <span className="rk-pr-kv-val">{value}</span>
                </div>
              ))}
            </div>
            {costNote(t) && <p className="rk-pr-hint">{costNote(t)}</p>}
          </section>
          <Rows
            title="By model"
            rows={data.models.map((m) => ({
              ...m,
              key: [m.provider, m.model, m.actual].join('\n'),
              label: m.actual ?? m.model ?? 'Unknown model',
              detail: [
                m.provider ?? '',
                m.model && m.model !== m.actual && !m.model.endsWith('/' + m.actual)
                  ? 'selected ' + m.model
                  : '',
              ],
            }))}
          />
          <Rows
            title="By work type"
            rows={data.kinds.map((k) => ({
              ...k,
              key: k.key ?? '',
              label: (k.key && kindLabels[k.key as Run['kind']]) || 'Unknown',
            }))}
          />
          <Rows
            title="By day"
            rows={data.days.map((d) => ({
              ...d,
              key: d.key ?? '',
              label: d.key ? day.format(new Date(d.key + 'T00:00:00Z')) : 'Unknown day',
            }))}
          />
        </>
      )}
    </>
  )
}
