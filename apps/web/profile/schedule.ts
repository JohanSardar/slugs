import type { Rule } from '../../../packages/contracts/index.ts'
import { wallTime } from '../../../packages/contracts/routineTime.ts'
import { formatDay, formatTime } from '../ghoul/index.ts'
import { week } from '../ghoul/Segmented.tsx'

/*
 * The server stores one trigger: a cron expression, `once:` a wall-clock time or
 * `event:` a name. The form offers plain choices that map onto it. A cron expression
 * the choices can't show stays exactly as written and opens under Advanced.
 */
export type Schedule =
  | { kind: 'time'; days: number[]; time: string }
  | { kind: 'every'; every: Interval }
  | { kind: 'once'; at: string }
  | { kind: 'event'; name: string }
  | { kind: 'cron'; cron: string }

// Cron restarts its count each hour or day, so only these divide it evenly.
const minutes = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30]
const hours = [1, 2, 3, 4, 6, 8, 12]
export type Interval = `${number}m` | `${number}h`
export function intervalText(every: Interval) {
  const n = parseInt(every)
  const unit = every.endsWith('m') ? 'minute' : 'hour'
  return n === 1 ? unit : n + ' ' + unit + 's'
}
/** The usual intervals. A routine already using another one keeps it in the list. */
export const intervals: Interval[] = [
  ...[5, 10, 15, 20, 30].map((n) => `${n}m` as const),
  ...hours.map((n) => `${n}h` as const),
]
const pad = (n: number) => String(n).padStart(2, '0')
const aliases: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
}

/** Every value in a cron field such as `1-5` or `9,17`, or nothing when it is more than that. */
function values(field: string, max: number): number[] | undefined {
  const found = new Set<number>()
  for (const part of field.split(',')) {
    const match = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(part)
    if (!match) return
    const from = Number(match[1])
    const to = Number(match[2] ?? from)
    if (from > to || to > max) return
    for (let n = from; n <= to; n++) found.add(n)
  }
  return [...found].sort((a, b) => a - b)
}
// Sunday is 0 and 7.
const weekdays = (field: string) => {
  if (field === '*') return []
  const days = values(field, 7)
  return days && [...new Set(days.map((d) => d % 7))].sort((a, b) => a - b)
}

export function readSchedule({ trigger, zone }: Pick<Rule, 'trigger' | 'zone'>): Schedule {
  const text = trigger.trim()
  if (text.startsWith('once:')) return { kind: 'once', at: wallTime(text.slice(5).trim(), zone) }
  if (text.startsWith('event:')) return { kind: 'event', name: text.slice(6).trim() }
  const cron: Schedule = { kind: 'cron', cron: text }
  const fields = (aliases[text] ?? text).split(/\s+/)
  if (fields.length !== 5) return cron
  const [minute, hour, date, month, weekday] = fields
  if (date !== '*' || month !== '*') return cron
  if (weekday === '*') {
    const step = (field: string) => (field === '*' ? 1 : Number(/^\*\/(\d+)$/.exec(field)?.[1]))
    if (hour === '*' && minutes.includes(step(minute)))
      return { kind: 'every', every: `${step(minute)}m` }
    if (minute === '0' && hours.includes(step(hour)))
      return { kind: 'every', every: `${step(hour)}h` }
  }
  const days = weekdays(weekday)
  if (days && /^\d{1,2}$/.test(minute) && /^\d{1,2}$/.test(hour) && +minute < 60 && +hour < 24)
    return {
      kind: 'time',
      days: days.length === 7 ? [] : days,
      time: pad(+hour) + ':' + pad(+minute),
    }
  return cron
}

export function writeSchedule(schedule: Schedule): string {
  if (schedule.kind === 'once') return 'once:' + schedule.at
  if (schedule.kind === 'event') return 'event:' + schedule.name.trim()
  if (schedule.kind === 'cron') return schedule.cron.trim()
  if (schedule.kind === 'every') {
    const count = parseInt(schedule.every)
    const step = count === 1 ? '*' : '*/' + count
    return schedule.every.endsWith('m') ? step + ' * * * *' : '0 ' + step + ' * * *'
  }
  const [hour, minute] = schedule.time.split(':').map(Number)
  const { days } = schedule
  const all = !days.length || days.length === 7
  return `${minute} ${hour} * * ${all ? '*' : days.join() === '1,2,3,4,5' ? '1-5' : days.join()}`
}

const list = (items: string[]) =>
  new Intl.ListFormat(undefined, { type: 'conjunction' }).format(items)
function daysText(days: number[]) {
  const key = days.join()
  if (!days.length || days.length === 7) return 'Every day'
  if (key === '1,2,3,4,5') return 'Weekdays'
  if (key === '0,6') return 'Weekends'
  const name = (d: number) =>
    new Intl.DateTimeFormat(undefined, {
      weekday: days.length === 1 ? 'long' : 'short',
      timeZone: 'UTC',
    }).format(Date.UTC(2023, 0, 1 + d))
  return (
    'Every ' +
    list(
      week()
        .filter((d) => days.includes(d))
        .map(name),
    )
  )
}

/** A cron expression in words, when it says something simple enough. */
function cronText(cron: string) {
  const [minute, hour, date, month, weekday] = (aliases[cron] ?? cron).split(/\s+/)
  if (month !== '*') return
  const days = weekdays(weekday)
  const hoursOn = values(hour, 23)
  if (!days || !hoursOn) return
  const when =
    date === '*' ? daysText(days) : weekday === '*' ? monthly(values(date, 31)) : undefined
  if (!when) return
  const at = values(minute, 59)
  if (at?.length && at.length * hoursOn.length <= 4)
    return (
      when + ' at ' + list(hoursOn.flatMap((h) => at.map((m) => formatTime(pad(h) + ':' + pad(m)))))
    )
  const step = minute === '*' ? 1 : minute === '0' ? 60 : Number(/^\*\/(\d+)$/.exec(minute)?.[1])
  const [first, last] = [hoursOn[0], hoursOn[hoursOn.length - 1]]
  if (!step || hoursOn.length !== last - first + 1) return
  const pace =
    step === 60 ? 'Every hour' : step === 1 ? 'Every minute' : 'Every ' + step + ' minutes'
  const end = pad(last) + ':' + pad(Math.floor(59 / step) * step)
  const span = formatTime(pad(first) + ':00') + '–' + formatTime(end)
  return (
    pace + ', ' + span + (when === 'Every day' ? '' : ', ' + when[0].toLowerCase() + when.slice(1))
  )
}
function monthly(dates?: number[]) {
  return dates && 'Monthly on day ' + list(dates.map(String))
}

/** One plain sentence for a routine's trigger. */
export function scheduleText(rule: Pick<Rule, 'trigger' | 'zone'>): string {
  const schedule = readSchedule(rule)
  if (schedule.kind === 'event') return 'On webhook · ' + schedule.name
  if (schedule.kind === 'every') return 'Every ' + intervalText(schedule.every)
  if (schedule.kind === 'time') return daysText(schedule.days) + ' at ' + formatTime(schedule.time)
  if (schedule.kind === 'once') {
    const [day, time] = schedule.at.split('T')
    return formatDay(day) + ' at ' + formatTime(time)
  }
  return cronText(schedule.cron) ?? 'Custom schedule'
}
