import { useRef, type KeyboardEvent } from 'react'
import './ghoul.css'

function step(event: KeyboardEvent<HTMLElement>) {
  const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
  if (!delta) return
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:enabled')]
  const at = items.indexOf(document.activeElement as HTMLElement)
  if (at < 0) return
  event.preventDefault()
  return items[(at + delta + items.length) % items.length]
}

/** One choice from a few, always visible. Arrow keys move the choice. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  block,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
  /** Fill the row with equal segments. */
  block?: boolean
}) {
  return (
    <div
      className="rk-segmented"
      role="radiogroup"
      aria-label={label}
      data-block={block || undefined}
      onKeyDown={(event) => {
        const next = step(event)
        next?.focus()
        next?.click()
      }}
    >
      {options.map((o, i) => {
        const selected = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (i === 0 && !options.some((x) => x.value === value)) ? 0 : -1}
            onClick={() => {
              if (!selected) onChange(o.value)
            }}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

// 2023-01-01 was a Sunday. Cron and Date both count days from Sunday.
const dayName = (day: number, weekday: 'long' | 'narrow' | 'short') =>
  new Intl.DateTimeFormat(undefined, { weekday, timeZone: 'UTC' }).format(
    Date.UTC(2023, 0, 1 + day),
  )
/** The first day of the week here, from 0 for Sunday. */
export function weekStart() {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number }
    weekInfo?: { firstDay: number }
  }
  return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 7) % 7
}
export const week = () => Array.from({ length: 7 }, (_, i) => (weekStart() + i) % 7)

/** Any number of weekdays, counted from 0 for Sunday. */
export function DayPicker({
  label,
  value,
  onChange,
}: {
  label: string
  value: readonly number[]
  onChange: (days: number[]) => void
}) {
  const row = useRef<HTMLDivElement>(null)
  return (
    <div
      ref={row}
      className="rk-days"
      role="group"
      aria-label={label}
      onKeyDown={(event) => step(event)?.focus()}
    >
      {week().map((day) => {
        const on = value.includes(day)
        return (
          <button
            key={day}
            type="button"
            aria-pressed={on}
            aria-label={dayName(day, 'long')}
            title={dayName(day, 'long')}
            onClick={() =>
              onChange(on ? value.filter((d) => d !== day) : [...value, day].sort((a, b) => a - b))
            }
          >
            {dayName(day, 'short')}
          </button>
        )
      })}
    </div>
  )
}
