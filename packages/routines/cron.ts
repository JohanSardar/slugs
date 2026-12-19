import { CronExpressionParser } from 'cron-parser'
import type { Dates } from './dates.ts'

type Schedule = { id: string; trigger: string; zone: string } & Partial<Dates>

function offsets(zone: string) {
  const format = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
  return (t: number) => {
    const name = format.formatToParts(t).find((p) => p.type === 'timeZoneName')!.value
    const [, sign, h, m, s] = /([+-])(\d\d):(\d\d)(?::(\d\d))?/.exec(name) ?? []
    return sign ? (sign === '-' ? -1 : 1) * (+h * 3600 + +m * 60 + +(s ?? 0)) * 1000 : 0
  }
}

const day = 86_400_000
// No clock change moves by more than two hours.
const margin = 2 * 3_600_000

// cron-parser only handles clock changes of a whole hour and can fail near
// Lord Howe's 30-minute changes. Match the expression on wall time, then find
// each wall time's instant. A skipped time moves forward by the size of the
// gap. A repeated time runs once, unless the expression runs every hour.
export function nextCron({ trigger, zone, id, starts_at, ends_at }: Schedule, after: Date) {
  // Search strictly after the cursor. A start on a matching time includes it.
  const start = starts_at && starts_at > after ? +starts_at : null
  const cursor = start === null ? +after : start - 1
  const offsetAt = offsets(zone)
  // Away from a clock change, wall order is instant order.
  const quiet = (t: number) => offsetAt(t - margin) === offsetAt(t + margin)
  const wall = CronExpressionParser.parse(trigger, {
    tz: 'UTC',
    currentDate: new Date(cursor + offsetAt(cursor) - (quiet(cursor) ? 0 : margin)),
    hashSeed: id,
  })
  const everyHour = wall.fields.hour.values.length === 24
  let best: number | undefined
  let bestWall = 0
  let settled = false
  for (;;) {
    const w = wall.next().getTime()
    if (best !== undefined && (settled || w > bestWall + margin)) break
    const early = w - offsetAt(w - day)
    const late = w - offsetAt(w + day)
    const real = [...new Set([early, late])]
      .filter((t) => t + offsetAt(t) === w)
      .sort((x, y) => x - y)
    // A repeated time runs at its first copy, or the second when an explicit
    // start excludes the first.
    const runs = !real.length
      ? [early]
      : everyHour
        ? real
        : real.filter((t) => start === null || t >= start).slice(0, 1)
    for (const t of runs)
      if (t > cursor && (best === undefined || t < best)) {
        best = t
        bestWall = w
        settled = quiet(t)
      }
  }
  return ends_at && best >= +ends_at ? null : new Date(best)
}
