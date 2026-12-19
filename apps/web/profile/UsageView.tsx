import { Button } from '@ghoul/ui'
import type { SlugUsage, Spend } from '../../../packages/diagnostics/index.ts'
import type { Slug } from '../../../packages/contracts/index.ts'
import { deviceZone, useApp, useRead } from '../client.ts'
import { ProfileNotice } from './Feedback.tsx'
import { calls, cost, costNote, dayLabel, duration, kindLabel, money, n } from '../spend.ts'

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

export function UsageView({ slug }: { slug: Slug }) {
  const { state } = useApp()
  // Read again when this Slug's work starts, calls a tool, changes state or finishes.
  const { data, error, retry } = useRead<SlugUsage>(
    'diagnostics/usage?' + new URLSearchParams({ slug: slug.id, zone: deviceZone() }),
    state.runs
      .filter((r) => r.slug === slug.id)
      .map((r) => [r.id, r.state, r.updated, r.revision, r.operations?.length].join(':'))
      .join(),
  )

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
        Each model call this Slug made, including its Helpers and Routines. Read from this
        Instance’s saved records.
      </p>
      {error && (
        <ProfileNotice message={error}>
          <Button variant="quiet" size="small" onClick={retry}>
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
        <p className="rk-pr-hint">No model calls recorded for {slug.name} yet.</p>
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
              label: kindLabel(k.key),
            }))}
          />
          <Rows
            title="By day"
            rows={data.days.map((d) => ({
              ...d,
              key: d.key ?? '',
              label: dayLabel(d.key),
            }))}
          />
        </>
      )}
    </>
  )
}
