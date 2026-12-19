// The editor and server use the Routine zone, independent of either device's zone.
function partsIn(zone: string) {
  const format = new Intl.DateTimeFormat('en', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  })
  return (date: number) => {
    const { year, month, day, hour, minute, second, fractionalSecond } = Object.fromEntries(
      format.formatToParts(date).map(({ type, value }) => [type, value]),
    )
    const y = year.length > 4 ? '+' + year.padStart(6, '0') : year.padStart(4, '0')
    const base = `${y}-${month}-${day}T${hour}:${minute}`
    const fraction = fractionalSecond.replace(/0+$/, '')
    if (fraction) return `${base}:${second}.${fraction}`
    return second === '00' ? base : `${base}:${second}`
  }
}

export function wallTime(raw: string, zone: string) {
  const instant = /(?:Z|[+-]\d\d:?\d\d)$/i.test(raw)
  return partsIn(instant ? zone : 'UTC')(Date.parse(instant ? raw : raw + 'Z'))
}

const day = 86_400_000

// Sample the zone on both sides of a possible offset change. Verify each
// candidate by projecting it back. A gap has no matches, a fold has two.
export function localInstants(value: string, zone: string, startOfDay = false) {
  const wall = Date.parse(value + 'Z')
  if (!Number.isFinite(wall)) return []
  const format = partsIn(zone)
  const project = (t: number) => Date.parse(format(t) + 'Z')
  const candidates = new Set([wall - day, wall + day].map((t) => wall + t - project(t)))
  const matches = [...candidates].filter((t) => project(t) === wall).sort((a, b) => a - b)
  if (matches.length || !startOfDay) return matches.map((t) => new Date(t))

  // Some zones change clocks at midnight. A calendar day begins at its first
  // real instant, even when 00:00 does not exist.
  let lo = wall - day,
    hi = wall + day
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (project(mid) < wall) lo = mid
    else hi = mid
  }
  return [new Date(hi)]
}
