import { ArrowRight, Check, ChevronDown, Copy } from 'lucide-react'
import { useId, useState } from 'react'
import { Button, IconButton } from '@ghoul/ui'
import type { Place, Trip } from '../../../packages/contracts/index.ts'
import { useApp } from '../client.ts'
import { Frame, type Of } from './parts.tsx'
import { useRespond } from './respond.ts'

const placeText = (p: Place) => [p.place, p.time, p.day && `(${p.day})`].filter(Boolean).join(' ')
const tripText = (t: Trip) =>
  [
    [t.name, t.detail].filter(Boolean).join(' '),
    [t.from, t.to].flatMap((p) => (p ? [placeText(p)] : [])).join(' → '),
    t.price,
  ]
    .filter(Boolean)
    .join(', ')

function When({ place }: { place: Place }) {
  return (
    <span className="rk-trip-place">
      {place.place && <small>{place.place}</small>}
      <b>{place.time}</b>
      {place.day && <small>{place.day}</small>}
    </span>
  )
}

export function Booking({ card }: { card: Of<'booking'> }) {
  const { toast } = useApp()
  const { ready, answered, respond } = useRespond(card)
  const [open, setOpen] = useState<number>()
  const [busy, setBusy] = useState(false)
  const id = useId()
  const line = (trip: Trip) => `Choose ${tripText(trip)}.`
  const options = card.mode === 'options'
  const answer = options
    ? answered((body) => card.trips.some((trip) => line(trip) === body))
    : undefined
  return (
    <Frame type="booking" title={card.title}>
      {card.subtitle && <p className="rk-booking-sub">{card.subtitle}</p>}
      <ul className="rk-trips" data-mode={card.mode}>
        {card.trips.map((trip, index) => {
          const chosen = answer === line(trip)
          const expanded = open === index
          const summary = (
            <>
              <span className="rk-trip-name">
                {trip.name}
                {trip.detail && <small>{trip.detail}</small>}
              </span>
              <span className="rk-trip-price">{trip.price}</span>
              <span className="rk-trip-route">
                <When place={trip.from} />
                {trip.to && (
                  <>
                    <ArrowRight size={14} aria-label="to" />
                    <When place={trip.to} />
                  </>
                )}
              </span>
              <span className="rk-trip-facts">{trip.facts?.join(' · ')}</span>
            </>
          )
          const more = !!trip.more?.length && (
            <dl className="rk-trip-more">
              {trip.more.map((row, i) => (
                <div key={i}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
            </dl>
          )
          return (
            <li key={index} data-chosen={chosen || undefined} data-open={expanded || undefined}>
              {options ? (
                <>
                  <button
                    type="button"
                    className="rk-trip"
                    aria-expanded={expanded}
                    aria-controls={id + index}
                    onClick={() => setOpen(expanded ? undefined : index)}
                  >
                    {summary}
                    <span className="rk-trip-mark" aria-hidden="true">
                      {chosen ? <Check size={16} /> : <ChevronDown size={16} />}
                    </span>
                  </button>
                  <div
                    className="rk-fold"
                    id={id + index}
                    inert={!expanded}
                    data-open={expanded || undefined}
                  >
                    <div>
                      <div className="rk-trip-detail">
                        {more}
                        {chosen ? (
                          <p role="status">Your choice</p>
                        ) : (
                          <Button
                            variant="solid"
                            size="small"
                            disabled={busy || !ready}
                            onClick={async () => {
                              setBusy(true)
                              await respond(line(trip))
                              setBusy(false)
                            }}
                          >
                            Choose this one
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="rk-trip">{summary}</div>
                  {more}
                </>
              )}
            </li>
          )
        })}
      </ul>
      {(card.reference || card.total) && (
        <footer className="rk-booking-foot">
          {card.reference && (
            <span>
              Confirmation <b>{card.reference}</b>
              <IconButton
                label="Copy confirmation"
                title="Copy confirmation"
                variant="quiet"
                size="small"
                onClick={() =>
                  navigator.clipboard.writeText(card.reference!).then(
                    () => toast('Copied'),
                    () => toast('Clipboard unavailable. Select the code to copy it.'),
                  )
                }
              >
                <Copy size={14} />
              </IconButton>
            </span>
          )}
          {card.total && (
            <span className="rk-booking-total">
              Total <b>{card.total}</b>
            </span>
          )}
        </footer>
      )}
    </Frame>
  )
}
