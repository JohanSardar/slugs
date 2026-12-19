import type { Spend } from '../../packages/diagnostics/index.ts'
import type { Run } from '../../packages/contracts/index.ts'
import { kindLabels } from './activity/shared.tsx'

const count = new Intl.NumberFormat()
export const n = (v: number) => count.format(v)
export const calls = (v: number) => n(v) + (v === 1 ? ' call' : ' calls')
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
export const dayLabel = (key: string | null) =>
  key ? day.format(new Date(key + 'T00:00:00Z')) : 'Unknown day'
export const kindLabel = (key: string | null) =>
  (key && kindLabels[key as Run['kind']]) || 'Unknown'
export function duration(ms: number | null) {
  if (ms === null) return '—'
  if (ms < 10) return `${Number(ms.toFixed(1))} ms`
  if (Math.round(ms) < 1000) return `${Math.round(ms)} ms`
  if (ms < 10000) return `${(ms / 1000).toFixed(1)} s`
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`
}

export function money(v: number) {
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: 'USD',
    ...(v === 0 || Math.abs(v) >= 1 ? {} : { maximumSignificantDigits: 3 }),
  }).format(v)
}

/** Billed and estimated amounts stay apart. Calls without a price or usage are counted, never priced. */
export function cost(s: Spend) {
  return [
    s.billed > 0 && money(s.billedCost) + ' billed',
    s.estimated > 0 && money(s.estimatedCost) + ' estimated',
    s.unpriced > 0 && n(s.unpriced) + ' not priced',
    s.unreported > 0 && n(s.unreported) + ' with no usage reported',
  ].filter((fact): fact is string => !!fact)
}

export type Priced = 'billed' | 'estimated' | 'unpriced' | 'unreported'
const num = (v: unknown) => (typeof v === 'number' ? v : undefined)

/** The category the diagnostics summary gives one saved `model.finished` usage record. */
export function priced(usage: unknown): { kind: Priced; cost?: number } {
  const u = usage && typeof usage === 'object' ? (usage as Record<string, unknown>) : undefined
  const c = u?.cost && typeof u.cost === 'object' ? (u.cost as Record<string, unknown>) : {}
  const total = num(c.total)
  const tokens = ['input', 'output', 'cacheRead', 'cacheWrite'].reduce(
    (sum, k) => sum + (num(u?.[k]) ?? 0),
    0,
  )
  if (c.totalFromProvider === true && total !== undefined) return { kind: 'billed', cost: total }
  if (total !== undefined && total !== 0) return { kind: 'estimated', cost: total }
  return { kind: u && tokens > 0 ? 'unpriced' : 'unreported' }
}

/** What the estimated and not priced figures mean, when either is present. */
export function costNote(s: Spend) {
  return [
    s.estimated > 0 && 'Estimated costs use Pi’s catalog prices.',
    s.unpriced > 0 && 'Not priced calls reported tokens without a price.',
  ]
    .filter(Boolean)
    .join(' ')
}
