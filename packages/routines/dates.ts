import { localInstants, wallTime } from '../contracts/routineTime.ts'
import { Problem } from '../db/index.ts'

export type Dates = { starts_at: Date | null; ends_at: Date | null }

export function inside({ starts_at, ends_at }: Dates, at: Date) {
  return (!starts_at || at >= starts_at) && (!ends_at || at < ends_at)
}

// The model or editor supplies ISO fields. Only a calendar date, never a timed
// end, includes the entire final day in the selected zone.
export function boundary(raw: string | null, zone: string, side: 'start' | 'end') {
  if (raw === null) return null
  const value = raw.trim()
  const match =
    /^(\d{4}-\d\d-\d\d)(?:T((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/i.exec(
      value,
    )
  const date = new Date(value.slice(0, 10) + 'T00:00:00Z')
  if (!match || isNaN(+date) || date.toISOString().slice(0, 10) !== match[1])
    throw new Problem(`Choose a valid ${side} date or ISO date and time.`)
  const [, day, time, offset] = match
  if (!time) {
    const [first] = localInstants(day + 'T00:00', zone, true)
    if (!wallTime(first.toISOString(), zone).startsWith(day))
      throw new Problem(`${day} does not exist in ${zone}.`)
    if (side === 'start') return first
    date.setUTCDate(date.getUTCDate() + 1)
    return localInstants(date.toISOString().slice(0, -1), zone, true)[0]
  }
  if (offset) return new Date(value)
  const options = localInstants(value, zone)
  if (!options.length)
    throw new Problem(`That ${side} time does not exist in ${zone}. Choose a different time.`)
  if (options.length > 1)
    throw new Problem(
      `That ${side} time occurs twice in ${zone}. Choose an offset or an instant: ${options.map((v) => v.toISOString()).join(' or ')}.`,
    )
  return options[0]
}
