import { Surface } from '../appearance/Surface.tsx'
import { Minus, Plus } from 'lucide-react'
import { useId, useMemo, useState, type CSSProperties } from 'react'
import { IconButton } from '@ghoul/ui'
import { Disclosure } from '../ghoul/index.ts'
import { Markdown } from './markdown.tsx'
import { CiteButton, citable, Photo, type Cite, type Of } from './parts.tsx'

function money(currency: string, whole: boolean) {
  try {
    // Whole amounts read as $970 rather than $970.00.
    const format = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      ...(whole && { minimumFractionDigits: 0 }),
    })
    return (n: number) => format.format(n)
  } catch {
    // An unknown code still shows the amounts, labeled with the code the Slug gave.
    const plain = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
    return (n: number) => plain.format(n) + ' ' + currency
  }
}
const count = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

/** Lines of count × rate, all multiplied by an amount people can change. */
export function Estimate({ card, onReference }: { card: Of<'estimate'>; onReference: Cite }) {
  const id = useId()
  const whole = card.items.every((i) => Number.isInteger(i.rate) && Number.isInteger(i.count))
  const format = useMemo(() => money(card.currency, whole), [card.currency, whole])
  const [amount, setAmount] = useState(card.quantity?.value ?? 1)
  const unit = card.quantity && (amount === 1 ? card.quantity.one : card.quantity.other)
  const lines = card.items.map((item) => ({ ...item, total: item.count * item.rate * amount }))
  const total = lines.reduce((sum, line) => sum + line.total, 0)
  const arithmetic =
    '(' +
    card.items.map((i) => format(i.rate) + ' × ' + count.format(i.count)).join(' + ') +
    ')' +
    (card.quantity ? ' × ' + amount : '') +
    ' = ' +
    format(total)
  const describe = (line: (typeof lines)[number]) =>
    card.title +
    ' — ' +
    line.name +
    ': ' +
    count.format(line.count) +
    ' ' +
    card.count.toLowerCase() +
    ' × ' +
    format(line.rate * amount) +
    ' = ' +
    format(line.total)
  return (
    <section className="rk-rich" data-type="estimate" aria-labelledby={id}>
      <Surface region="card" />
      <div className="rk-est-head">
        <h3 className="rk-rich-title" id={id}>
          {card.title}
        </h3>
        <strong className="rk-est-total" aria-live="polite">
          {format(total)}
        </strong>
        {card.quantity && (
          <div className="rk-est-amount" role="group" aria-label={card.quantity.other}>
            <IconButton
              label={'Fewer ' + card.quantity.other}
              variant="quiet"
              size="small"
              disabled={amount <= 1}
              onClick={() => setAmount(amount - 1)}
            >
              <Minus size={16} />
            </IconButton>
            <span>
              {amount} {unit}
            </span>
            <IconButton
              label={'More ' + card.quantity.other}
              variant="quiet"
              size="small"
              onClick={() => setAmount(amount + 1)}
            >
              <Plus size={16} />
            </IconButton>
          </div>
        )}
      </div>
      {total > 0 && (
        <div
          className="rk-est-band"
          role="img"
          aria-label={lines.map((l) => l.name + ' ' + format(l.total)).join(', ')}
        >
          {lines.map((line, index) =>
            line.total > 0 ? (
              <span key={index} style={{ flexGrow: line.total, '--rk-i': index } as CSSProperties}>
                <small>{line.name}</small>
              </span>
            ) : null,
          )}
        </div>
      )}
      <table className="rk-est-table">
        <thead>
          <tr>
            <th scope="col">
              <span className="rk-sr">Item</span>
            </th>
            <th scope="col">{card.count}</th>
            <th scope="col">{card.rate}</th>
            <th scope="col">Total</th>
            <td aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const text = describe(line)
            return (
              <tr
                key={index}
                className="rk-rich-row"
                {...citable(() => onReference(text, line.name))}
              >
                <th scope="row">
                  <span>
                    {line.image && <Photo className="rk-est-thumb" image={line.image} alt="" />}
                    {line.name}
                  </span>
                </th>
                <td>{count.format(line.count)}</td>
                <td>{format(line.rate * amount)}</td>
                <td>{format(line.total)}</td>
                <td className="rk-compare-cite">
                  <CiteButton name={line.name} onCite={() => onReference(text, line.name)} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <Disclosure className="rk-est-math" summary="How I calculated this">
        {card.note?.trim() && <Markdown body={card.note} />}
        <pre
          className="rk-rich-row"
          {...citable(() => onReference(card.title + ' — ' + arithmetic, card.title))}
        >
          <code>{arithmetic}</code>
        </pre>
      </Disclosure>
    </section>
  )
}
