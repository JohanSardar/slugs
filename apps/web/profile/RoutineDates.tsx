import { useId, useRef } from 'react'
import { Button, IconButton } from '@ghoul/ui'
import { Plus, X } from 'lucide-react'
import { DateField, Select, TimeField } from '../ghoul/index.ts'
import { localInstants, wallTime } from '../../../packages/contracts/routineTime.ts'

export type SavedDate = { day: string; time: string; instant?: string }

// At a day boundary the final included millisecond is on the preceding
// calendar date. Don't subtract 24 hours across a clock change.
export function dateField(
  iso: string | null | undefined,
  zone: string,
  end = false,
): SavedDate | undefined {
  if (!iso) return
  const [day, time] = wallTime(iso, zone).split('T')
  const prior = wallTime(new Date(Date.parse(iso) - 1).toISOString(), zone).split('T')[0]
  if (day !== prior) return { day: end ? prior : day, time: '' }
  return { day, time, instant: iso }
}

function offset(date: Date, zone: string) {
  return new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(date)
    .find((p) => p.type === 'timeZoneName')?.value
}

export function savedDate(field: SavedDate | undefined, zone: string) {
  if (!field) return null
  const { day, time, instant } = field
  if (!time) return day
  const local = day + 'T' + time
  return instant && localInstants(local, zone).some((t) => t.toISOString() === instant)
    ? instant
    : local
}

export function formatRoutineTime(iso: string, zone: string, field?: SavedDate) {
  const [day, time] = field ? [field.day, field.time] : wallTime(iso, zone).split('T')
  const date = new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(day + 'T00:00Z'))
  return time ? `${date} · ${time} ${offset(new Date(iso), zone)}` : date
}

export function DateSummary({
  iso,
  zone,
  end = false,
}: {
  iso?: string | null
  zone: string
  end?: boolean
}) {
  const field = dateField(iso, zone, end)
  if (!iso || !field) return null
  return (
    <>
      <dt>{end ? (field.time ? 'Stops' : 'Through') : 'Starts'}</dt>
      <dd>
        <time dateTime={iso}>{formatRoutineTime(iso, zone, field)}</time>
      </dd>
    </>
  )
}

export function RoutineDate({
  side,
  value,
  zone,
  change,
}: {
  side: 'Start' | 'End'
  value?: SavedDate
  zone: string
  change: (value?: SavedDate) => void
}) {
  const id = useId()
  const add = useRef<HTMLButtonElement>(null)
  const label = side.toLowerCase()
  if (!value)
    return (
      <Button ref={add} variant="quiet" size="small" onClick={() => change({ day: '', time: '' })}>
        <Plus size={14} aria-hidden /> {side} date
      </Button>
    )
  const { day, time, instant } = value
  const options = day && time ? localInstants(day + 'T' + time, zone) : undefined
  return (
    <div className="rk-pr-field rk-routine-date">
      <div className="rk-routine-date-fields">
        <DateField
          label={side + ' date'}
          value={day}
          onChange={(day) => change({ ...value, day })}
        />
        <TimeField
          label={side + ' time'}
          value={time}
          empty={side === 'End' ? 'End of day' : 'Start of day'}
          describedBy={id}
          onChange={(time) => change({ ...value, time })}
        />
        <IconButton
          variant="quiet"
          size="small"
          label={'Remove ' + label + ' date'}
          onClick={() => {
            change()
            requestAnimationFrame(() => add.current?.focus())
          }}
        >
          <X size={14} aria-hidden />
        </IconButton>
      </div>
      {options && options.length > 1 && (
        <Select
          label={side + ' time offset'}
          size="small"
          placeholder={'Choose which ' + time}
          value={options.some((o) => o.toISOString() === instant) ? (instant ?? '') : ''}
          onChange={(next) => change({ ...value, instant: next })}
          options={options.map((option, i) => ({
            value: option.toISOString(),
            label: (i === 0 ? 'First' : 'Second') + ' · ' + offset(option, zone),
          }))}
        />
      )}
      <span className="rk-pr-hint" id={id}>
        {options?.length === 0
          ? `That time does not exist in ${zone}.`
          : side === 'End'
            ? time
              ? 'Stops at this time.'
              : 'Includes the whole day.'
            : !time && 'Starts at the beginning of the day.'}
      </span>
    </div>
  )
}
