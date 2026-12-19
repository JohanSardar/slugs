import { ArrowDown, ArrowUp, ArrowUpDown, Check } from 'lucide-react'
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react'
import { InlineMarkdown } from './markdown.tsx'
import { CiteButton, citable, empty, Frame, type Cite, type Of } from './parts.tsx'

// ── Compare ──────────────────────────────────────────────────────────────────

const numeric = (cell: string) => {
  const match = cell.replace(/[\s,]/g, '').match(/^[^\d.-]{0,3}(-?\d+(?:\.\d+)?)/)
  return match ? Number(match[1]) : null
}
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function compareCells(a: string, b: string) {
  const x = numeric(a)
  const y = numeric(b)
  if (x !== null && y !== null && x !== y) return x - y
  return collator.compare(a, b)
}

/** Picks the stacked layout when each column would get less than about nine characters. */
function useStacked(columns: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [stacked, setStacked] = useState(false)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const em = parseFloat(getComputedStyle(node).fontSize) || 14
      setStacked(columns > 2 && node.clientWidth < columns * em * 9.5)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [columns])
  return [ref, stacked] as const
}

export function Compare({ card, onReference }: { card: Of<'compare'>; onReference: Cite }) {
  const width = Math.max(card.columns.length, ...card.rows.map((row) => row.length))
  const columns = Array.from({ length: width }, (_, index) => card.columns[index] ?? '')
  const [sort, setSort] = useState<{ column: number; direction: 1 | -1 } | null>(null)
  const [ref, stacked] = useStacked(width)
  const rows = useMemo(() => {
    const indexed = card.rows.map((row, index) => ({ row, index }))
    if (!sort) return indexed
    return [...indexed].sort(
      (a, b) =>
        sort.direction * compareCells(a.row[sort.column] ?? '', b.row[sort.column] ?? '') ||
        a.index - b.index,
    )
  }, [card.rows, sort])

  const toggle = (column: number) =>
    setSort((current) =>
      current?.column !== column
        ? { column, direction: 1 }
        : current.direction === 1
          ? { column, direction: -1 }
          : null,
    )

  const describe = (row: string[]) =>
    card.title +
    ' — ' +
    row
      .map((cell, index) => (index === 0 || !columns[index] ? cell : columns[index] + ': ' + cell))
      .filter(Boolean)
      .join('; ')

  return (
    <Frame type="compare" title={card.title}>
      {rows.length === 0 ? (
        empty('No rows.')
      ) : (
        <div className="rk-compare" ref={ref} data-layout={stacked ? 'stacked' : 'table'}>
          <table role="table">
            <thead role="rowgroup">
              <tr role="row">
                {columns.map((column, index) => (
                  <th
                    role="columnheader"
                    scope="col"
                    key={index}
                    aria-sort={
                      sort?.column === index
                        ? sort.direction === 1
                          ? 'ascending'
                          : 'descending'
                        : undefined
                    }
                  >
                    <button type="button" onClick={() => toggle(index)}>
                      <span>{column || <span className="rk-sr">Column {index + 1}</span>}</span>
                      <span className="rk-sort" aria-hidden="true">
                        {sort?.column !== index ? (
                          <ArrowUpDown size={12} />
                        ) : sort.direction === 1 ? (
                          <ArrowUp size={12} />
                        ) : (
                          <ArrowDown size={12} />
                        )}
                      </span>
                    </button>
                  </th>
                ))}
                <td role="cell" className="rk-compare-cite" aria-hidden="true" />
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map(({ row, index }) => {
                const text = describe(row)
                return (
                  <tr
                    role="row"
                    key={index}
                    className="rk-rich-row"
                    {...citable(() => onReference(text, row[0] || card.title))}
                  >
                    {columns.map((column, cell) => {
                      const value = row[cell] ?? ''
                      const content = value ? (
                        <span>
                          <InlineMarkdown text={value} />
                        </span>
                      ) : (
                        <span className="rk-blank" aria-label="Empty">
                          —
                        </span>
                      )
                      return cell === 0 ? (
                        <th role="rowheader" scope="row" key={cell} data-label={column}>
                          {content}
                        </th>
                      ) : (
                        <td
                          role="cell"
                          key={cell}
                          data-label={column}
                          data-unlabeled={(!value && !column) || undefined}
                        >
                          {content}
                        </td>
                      )
                    })}
                    <td role="cell" className="rk-compare-cite">
                      <CiteButton
                        name={row[0] || 'row ' + (index + 1)}
                        onCite={() => onReference(text, row[0] || card.title)}
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Frame>
  )
}

// ── Chart ────────────────────────────────────────────────────────────────────

const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const small = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 })
// Values below one keep their significant digits, so 0.004 never reads as 0.
const format = (value: number) =>
  (Math.abs(value) < 1 ? small : whole).format(value).replace(/^-/, '\u2212')

export function Chart({ card, onReference }: { card: Of<'chart'>; onReference: Cite }) {
  const values = card.values.map((item) => (Number.isFinite(item.value) ? item.value : 0))
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  const span = high - low || 1
  const zero = -low / span
  const unit = card.unit?.trim() ?? ''
  const join = unit && !/^[%‰°]/.test(unit) ? ' ' : ''

  return (
    <Frame type="chart" title={card.title}>
      <ol
        className="rk-chart"
        style={{ '--rk-zero': zero } as CSSProperties}
        data-signed={low < 0 || undefined}
      >
        {card.values.map((item, index) => {
          const value = values[index]
          const shown = Number.isFinite(item.value) ? format(item.value) : '—'
          const text = card.title + ' — ' + item.label + ': ' + shown + join + unit
          return (
            <li
              key={index}
              className="rk-rich-row"
              {...citable(() => onReference(text, item.label))}
            >
              <span className="rk-chart-label">
                <InlineMarkdown text={item.label} />
              </span>
              <CiteButton name={item.label} onCite={() => onReference(text, item.label)} />
              <span className="rk-chart-value">
                <span>{shown}</span>
                {unit && <span className="rk-chart-unit">{join + unit}</span>}
              </span>
              <span
                className="rk-chart-track"
                aria-hidden="true"
                style={
                  {
                    '--rk-from': value < 0 ? zero + value / span : zero,
                    '--rk-size': Math.abs(value) / span,
                    '--rk-i': Math.min(index, 12),
                  } as CSSProperties
                }
                data-sign={value < 0 ? 'negative' : value === 0 ? 'zero' : 'positive'}
              >
                <span className="rk-chart-bar" />
              </span>
            </li>
          )
        })}
      </ol>
    </Frame>
  )
}

// ── Choice ───────────────────────────────────────────────────────────────────

/** A, B, C… and then numbers, for the rare list longer than the alphabet. */
const letter = (index: number) => (index < 26 ? String.fromCharCode(65 + index) : String(index + 1))

export function Choice({
  card,
  selected,
  onChoose,
}: {
  card: Of<'choice'>
  selected?: number
  onChoose: (text: string, index: number) => Promise<boolean>
}) {
  const [picked, setPicked] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const chosen = selected ?? picked

  const choose = async (index: number) => {
    if (sending) return
    setSending(true)
    try {
      if (await onChoose(card.options[index], index)) setPicked(index)
    } finally {
      setSending(false)
    }
  }
  // With an option focused, arrows move between them and a letter chooses its option.
  const move = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
    const lettered = card.options.findIndex((_, i) => letter(i) === event.key.toUpperCase())
    if (lettered >= 0) {
      event.preventDefault()
      list.current?.querySelectorAll('button')[lettered]?.focus()
      void choose(lettered)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const buttons = [...(list.current?.querySelectorAll('button') ?? [])]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    event.preventDefault()
    const next = (at + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next].focus()
  }

  return (
    <Frame type="choice" title={card.title}>
      {card.options.length === 0 ? (
        empty('No options.')
      ) : (
        <ul
          className="rk-choice"
          ref={list}
          onKeyDown={move}
          data-chosen={chosen !== null || undefined}
        >
          {card.options.map((option, index) => (
            <li key={index}>
              <button
                type="button"
                aria-disabled={sending || undefined}
                aria-label={chosen === index ? option + ', chosen' : undefined}
                data-chosen={chosen === index || undefined}
                onClick={() => choose(index)}
              >
                <kbd className="rk-choice-key" aria-hidden="true">
                  {letter(index)}
                </kbd>
                <span className="rk-choice-text">{option}</span>
                {chosen === index && (
                  <span className="rk-choice-mark" aria-hidden="true">
                    <Check size={16} />
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="rk-sr" role="status">
        {picked !== null ? 'Chose ' + card.options[picked] : ''}
      </p>
    </Frame>
  )
}
