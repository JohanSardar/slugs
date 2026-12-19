import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button, IconButton, Popover, SearchList, type SearchListItem } from '@ghoul/ui'
import { Calendar, ChevronLeft, ChevronRight, Clock } from 'lucide-react'
import { week } from './Segmented.tsx'
import './ghoul.css'

/*
 * Dates are 'YYYY-MM-DD', times are 'HH:mm' with optional seconds and the two
 * joined by 'T' are a wall-clock moment. They carry no zone, exactly like the native
 * inputs these replace, so every caller keeps its own time-zone rules.
 */
const pad = (n: number) => String(n).padStart(2, '0')
const utc = (day: string) => Date.parse(day + 'T00:00Z')
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const DAY = 86_400_000
const valid = (day: string) => /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(utc(day))
function today() {
  const now = new Date()
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate())
}
function addMonths(day: string, count: number) {
  const at = new Date(utc(day))
  const month = at.getUTCMonth() + count
  // The last day of the target month, so January 31 moves to February 28.
  const last = new Date(Date.UTC(at.getUTCFullYear(), month + 1, 0)).getUTCDate()
  return toDay(Date.UTC(at.getUTCFullYear(), month, Math.min(at.getUTCDate(), last)))
}
const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(utc(day))

export const formatDay = (day: string) =>
  valid(day)
    ? format(day, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
    : ''

/** A stored 24-hour time the way this person writes times. */
export function formatTime(time: string) {
  const [hour, minute, second] = time.split(':')
  if (minute === undefined) return ''
  const at = Date.parse('2023-01-01T' + hour + ':' + minute + ':' + (second ?? '00') + 'Z')
  if (!Number.isFinite(at)) return time
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    second: second ? '2-digit' : undefined,
    timeZone: 'UTC',
  }).format(at)
}

type FieldTrigger = Parameters<Parameters<typeof Popover>[0]['trigger']>[0]
function FieldButton({
  popover,
  icon,
  label,
  text,
  placeholder,
  disabled,
  describedBy,
}: {
  popover: FieldTrigger
  icon: ReactNode
  label: string
  text: string
  placeholder: string
  disabled?: boolean
  describedBy?: string
}) {
  return (
    <span className="rk-select rk-moment" data-block="">
      <Button
        {...popover}
        variant="quiet"
        disabled={disabled}
        aria-label={label + ', ' + (text || placeholder)}
        aria-describedby={describedBy}
      >
        {icon}
        <span data-slot="value" data-placeholder={!text || undefined}>
          {text || placeholder}
        </span>
      </Button>
    </span>
  )
}

function MonthGrid({
  label,
  value,
  choose,
}: {
  label: string
  value: string
  choose: (day: string) => void
}) {
  const now = today()
  const [cursor, setCursor] = useState(valid(value) ? value : now)
  const grid = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  // The popover focuses its first control. Continue to the chosen day, and after
  // each key to the day it moved to. The month buttons keep their own focus.
  useEffect(() => {
    if (!follow.current) return
    follow.current = false
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true })
  }, [cursor])
  const month = cursor.slice(0, 7)
  const days = week()
  const first = utc(month + '-01')
  const start = first - days.indexOf(new Date(first).getUTCDay()) * DAY
  const weeks = Array.from({ length: 6 }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => toDay(start + (w * 7 + d) * DAY)),
  ).filter((row) => row.some((day) => day.startsWith(month)))

  function keys(event: KeyboardEvent) {
    const at = days.indexOf(new Date(utc(cursor)).getUTCDay())
    const next = {
      ArrowLeft: () => toDay(utc(cursor) - DAY),
      ArrowRight: () => toDay(utc(cursor) + DAY),
      ArrowUp: () => toDay(utc(cursor) - 7 * DAY),
      ArrowDown: () => toDay(utc(cursor) + 7 * DAY),
      Home: () => toDay(utc(cursor) - at * DAY),
      End: () => toDay(utc(cursor) + (6 - at) * DAY),
      PageUp: () => addMonths(cursor, event.shiftKey ? -12 : -1),
      PageDown: () => addMonths(cursor, event.shiftKey ? 12 : 1),
    }[event.key]
    if (!next) return
    event.preventDefault()
    follow.current = true
    setCursor(next())
  }
  return (
    <div className="rk-calendar">
      <header>
        <strong aria-live="polite">{format(cursor, { month: 'long', year: 'numeric' })}</strong>
        <IconButton
          label="Previous month"
          size="small"
          variant="quiet"
          onClick={() => setCursor(addMonths(cursor, -1))}
        >
          <ChevronLeft size={15} aria-hidden />
        </IconButton>
        <IconButton
          label="Next month"
          size="small"
          variant="quiet"
          onClick={() => setCursor(addMonths(cursor, 1))}
        >
          <ChevronRight size={15} aria-hidden />
        </IconButton>
      </header>
      <div role="grid" aria-label={label} ref={grid} onKeyDown={keys}>
        <div role="row">
          {weeks[0].map((day) => (
            <span key={day} role="columnheader" aria-label={format(day, { weekday: 'long' })}>
              {format(day, { weekday: 'narrow' })}
            </span>
          ))}
        </div>
        {weeks.map((row) => (
          <div role="row" key={row[0]}>
            {row.map((day) => (
              <div role="gridcell" key={day} aria-selected={day === value}>
                <button
                  type="button"
                  tabIndex={day === cursor ? 0 : -1}
                  aria-label={format(day, { dateStyle: 'full' })}
                  aria-current={day === now ? 'date' : undefined}
                  data-outside={!day.startsWith(month) || undefined}
                  onClick={() => choose(day)}
                >
                  {Number(day.slice(8))}
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>
      <footer>
        <Button size="small" variant="quiet" onClick={() => choose(now)}>
          Today
        </Button>
      </footer>
    </div>
  )
}

type ValueField = {
  /** The accessible name. Screen readers hear it with the current value. */
  label: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  describedBy?: string
}

/** A calendar in place of a native date input. */
export function DateField({ label, value, onChange, disabled, describedBy }: ValueField) {
  return (
    <Popover
      label={label}
      trigger={(popover) => (
        <FieldButton
          popover={popover}
          icon={<Calendar size={14} aria-hidden />}
          label={label}
          text={formatDay(value)}
          placeholder="Choose a date"
          disabled={disabled}
          describedBy={describedBy}
        />
      )}
    >
      {(close) => (
        <MonthGrid
          label={label}
          value={value}
          choose={(day) => {
            onChange(day)
            close()
          }}
        />
      )}
    </Popover>
  )
}

// “9”, “9:05”, “930”, “9 pm” and “21:30”. Without am or pm, an hour up to 12 means either.
export function readTime(text: string): string[] {
  const match = /^(\d{1,2})(?::?([0-5]\d))?\s*([ap])?\.?m?\.?$/i.exec(text.trim())
  if (!match) return []
  const hour = Number(match[1])
  const minute = match[2] ?? '00'
  const half = match[3]?.toLowerCase()
  if (half) {
    if (hour < 1 || hour > 12) return []
    return [pad((hour % 12) + (half === 'p' ? 12 : 0)) + ':' + minute]
  }
  if (hour > 23) return []
  if (hour === 0 || hour > 12 || match[1].startsWith('0')) return [pad(hour) + ':' + minute]
  return [hour % 12, (hour % 12) + 12].map((h) => pad(h) + ':' + minute)
}

const halfHours = Array.from({ length: 48 }, (_, i) => pad(i >> 1) + ':' + (i % 2 ? '30' : '00'))

/** Half-hour choices in place of a native time input. Typing reaches any minute. */
export function TimeField({
  label,
  value,
  onChange,
  disabled,
  describedBy,
  empty,
}: ValueField & {
  /** Offer clearing the time, with these words. */
  empty?: string
}) {
  const [query, setQuery] = useState('')
  const typed = readTime(query)
  const needle = query.trim().toLowerCase()
  const times = typed.length
    ? [...new Set([...typed, ...halfHours.filter((t) => formatTime(t).startsWith(needle))])]
    : [...new Set([...halfHours, ...(value ? [value] : [])])]
        .sort()
        .filter((t) => (formatTime(t) + ' ' + t).toLowerCase().includes(needle))
  function items(close: () => void): SearchListItem[] {
    const pick = (next: string) => () => {
      setQuery('')
      onChange(next)
      close()
    }
    return [
      ...(empty && !needle
        ? [{ id: 'none', label: empty, selected: !value, onSelect: pick('') }]
        : []),
      ...times.map((t) => ({
        id: t,
        label: formatTime(t),
        selected: t === value,
        onSelect: pick(t),
      })),
    ]
  }
  return (
    <Popover
      label={label}
      trigger={(popover) => (
        <FieldButton
          popover={popover}
          icon={<Clock size={14} aria-hidden />}
          label={label}
          text={formatTime(value)}
          placeholder={empty ?? 'Choose a time'}
          disabled={disabled}
          describedBy={describedBy}
        />
      )}
    >
      {(close) => (
        <div className="rk-times">
          <SearchList
            label={label}
            placeholder="Type a time"
            query={query}
            onQuery={setQuery}
            empty="Enter a time such as 9:05 or 21:30."
            items={items(close)}
          />
        </div>
      )}
    </Popover>
  )
}

/** A date and a time side by side, in place of a native date-and-time input. */
export function DateTimeField({ label, value, onChange, disabled, describedBy }: ValueField) {
  const [day = '', time = ''] = value.split('T')
  return (
    <div className="rk-datetime" role="group" aria-label={label}>
      <DateField
        label="Date"
        value={day}
        disabled={disabled}
        describedBy={describedBy}
        onChange={(next) => onChange(next + 'T' + (time || '09:00'))}
      />
      <TimeField
        label="Time"
        value={time}
        disabled={disabled}
        describedBy={describedBy}
        onChange={(next) => onChange((day || today()) + 'T' + next)}
      />
    </div>
  )
}
