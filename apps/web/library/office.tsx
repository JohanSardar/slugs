import { useEffect, useState } from 'react'
import { Button } from '@ghoul/ui'
import { strFromU8, unzipSync } from 'fflate'
import type { LibraryFile } from '../../../packages/contracts/index.ts'
import { describe } from '../client.ts'
import { fetchBytes } from './content.tsx'
import { extension } from './kinds.ts'

/** Word, Excel and PowerPoint files that the Library can read as text and tables. */
export const officeKinds = { docx: 'document', xlsx: 'sheet', pptx: 'slides' } as const
export const isOffice = (name: string) => Object.hasOwn(officeKinds, extension(name))

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'p'; text: string }
  | {
      type: 'table'
      rows: string[][]
    }
type Parsed =
  | { kind: 'document'; blocks: Block[] }
  | { kind: 'sheet'; sheets: { name: string; rows: string[][] }[] }
  | { kind: 'slides'; slides: string[][] }

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

function xml(files: Record<string, Uint8Array>, path: string) {
  const bytes = files[path]
  if (!bytes) return undefined
  const doc = new DOMParser().parseFromString(strFromU8(bytes), 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This file is damaged.')
  return doc
}

const children = (node: Element, ns: string, name: string) =>
  [...node.children].filter((c) => c.namespaceURI === ns && c.localName === name)

/** Relationship targets of one part, resolved against its folder. */
function relations(files: Record<string, Uint8Array>, part: string) {
  const slash = part.lastIndexOf('/')
  const folder = part.slice(0, slash)
  const doc = xml(files, folder + '/_rels/' + part.slice(slash + 1) + '.rels')
  const map = new Map<string, string>()
  for (const rel of doc ? [...doc.getElementsByTagName('Relationship')] : []) {
    const target = rel.getAttribute('Target') ?? ''
    const parts = (target.startsWith('/') ? target.slice(1) : folder + '/' + target).split('/')
    const path: string[] = []
    for (const p of parts) {
      if (p === '..') path.pop()
      else if (p && p !== '.') path.push(p)
    }
    map.set(rel.getAttribute('Id') ?? '', path.join('/'))
  }
  return map
}

function wordText(node: Element) {
  let text = ''
  for (const el of node.getElementsByTagNameNS(W, '*')) {
    if (el.localName === 't') text += el.textContent ?? ''
    else if (el.localName === 'tab') text += '\t'
    else if (el.localName === 'br' || el.localName === 'cr') text += '\n'
  }
  return text
}

function wordDocument(files: Record<string, Uint8Array>): Parsed {
  const body = xml(files, 'word/document.xml')?.getElementsByTagNameNS(W, 'body')[0]
  if (!body) throw new Error('This document has no readable text.')
  const blocks: Block[] = []
  for (const el of body.children) {
    if (el.namespaceURI !== W) continue
    if (el.localName === 'p') {
      const text = wordText(el)
      const style = el.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttributeNS(W, 'val') ?? ''
      const level = /^(?:Heading|Title)(\d)?$/i.exec(style)
      if (level && text.trim())
        blocks.push({ type: 'heading', level: Math.min(Number(level[1] ?? 1), 3), text })
      else blocks.push({ type: 'p', text })
    } else if (el.localName === 'tbl') {
      const rows = children(el, W, 'tr').map((tr) =>
        children(tr, W, 'tc').map((tc) => children(tc, W, 'p').map(wordText).join('\n')),
      )
      if (rows.length) blocks.push({ type: 'table', rows })
    }
  }
  // Keep blank lines between paragraphs but drop the empty ones at either end.
  while (blocks[0]?.type === 'p' && !blocks[0].text.trim()) blocks.shift()
  while (blocks.at(-1)?.type === 'p' && !(blocks.at(-1) as { text: string }).text.trim())
    blocks.pop()
  return { kind: 'document', blocks }
}

/** "BC12" → 54 (zero-based column). */
function column(ref: string) {
  let n = 0
  for (const c of /^[A-Z]+/.exec(ref)?.[0] ?? '') n = n * 26 + c.charCodeAt(0) - 64
  return n - 1
}

function sheet(files: Record<string, Uint8Array>): Parsed {
  const book = xml(files, 'xl/workbook.xml')
  if (!book) throw new Error('This workbook has no readable sheets.')
  const rels = relations(files, 'xl/workbook.xml')
  const shared = [
    ...(xml(files, 'xl/sharedStrings.xml')?.getElementsByTagNameNS(S, 'si') ?? []),
  ].map((si) => [...si.getElementsByTagNameNS(S, 't')].map((t) => t.textContent ?? '').join(''))
  const sheets = [...book.getElementsByTagNameNS(S, 'sheet')].map((entry) => {
    const name = entry.getAttribute('name') ?? 'Sheet'
    const doc = xml(files, rels.get(entry.getAttributeNS(R, 'id') ?? '') ?? '')
    const rows: string[][] = []
    for (const row of doc ? [...doc.getElementsByTagNameNS(S, 'row')] : []) {
      const index = Number(row.getAttribute('r') ?? rows.length + 1) - 1
      const cells: string[] = []
      for (const c of children(row, S, 'c')) {
        const type = c.getAttribute('t')
        // A formula saved without a calculated value still shows what it computes.
        const formula = children(c, S, 'f')[0]?.textContent
        const raw = children(c, S, 'v')[0]?.textContent ?? (formula ? '=' + formula : '')
        const value =
          type === 's'
            ? (shared[Number(raw)] ?? '')
            : type === 'inlineStr'
              ? [...c.getElementsByTagNameNS(S, 't')].map((t) => t.textContent).join('')
              : type === 'b'
                ? raw === '1'
                  ? 'TRUE'
                  : 'FALSE'
                : raw
        const at = c.getAttribute('r')
        cells[at ? column(at) : cells.length] = value
      }
      rows[index] = Array.from(cells, (v) => v ?? '')
    }
    return { name, rows: Array.from(rows, (r) => r ?? []) }
  })
  return { kind: 'sheet', sheets }
}

function slides(files: Record<string, Uint8Array>): Parsed {
  const deck = xml(files, 'ppt/presentation.xml')
  if (!deck) throw new Error('This presentation has no readable slides.')
  const rels = relations(files, 'ppt/presentation.xml')
  const P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
  const list = [...deck.getElementsByTagNameNS(P, 'sldId')].map((s) => {
    const doc = xml(files, rels.get(s.getAttributeNS(R, 'id') ?? '') ?? '')
    return [...(doc?.getElementsByTagNameNS(A, 'p') ?? [])]
      .map((p) => [...p.getElementsByTagNameNS(A, 't')].map((t) => t.textContent).join(''))
      .filter((line) => line.trim())
  })
  return { kind: 'slides', slides: list }
}

function parse(name: string, bytes: ArrayBuffer): Parsed {
  let files: Record<string, Uint8Array>
  try {
    // Only decompress the XML parts; embedded media stays compressed.
    files = unzipSync(new Uint8Array(bytes), {
      filter: (f) => f.name.endsWith('.xml') || f.name.endsWith('.rels'),
    })
  } catch {
    throw new Error('This file is damaged or isn’t an Office file.')
  }
  const kind = officeKinds[extension(name) as keyof typeof officeKinds]
  return kind === 'document' ? wordDocument(files) : kind === 'sheet' ? sheet(files) : slides(files)
}

function Grid({ rows }: { rows: string[][] }) {
  const width = Math.max(0, ...rows.map((r) => r.length))
  if (!rows.length || !width) return <p className="rk-lib-note">This sheet is empty.</p>
  return (
    <div className="rk-lib-table">
      <table>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {Array.from({ length: width }, (_, i) => (
                <td key={i}>{row[i] ?? ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Office({ row }: { row: LibraryFile }) {
  const [state, setState] = useState<{ id: string; value?: Parsed; error?: string }>()
  const [attempt, setAttempt] = useState(0)
  const [tab, setTab] = useState(0)
  const id = row.file + ':' + row.version
  useEffect(() => {
    let live = true
    fetchBytes(row)
      .then((bytes) => parse(row.name, bytes))
      .then(
        (value) => live && setState({ id, value }),
        (cause) => live && setState({ id, error: describe(cause) }),
      )
    return () => {
      live = false
    }
  }, [id, attempt])
  useEffect(() => setTab(0), [id])
  const current = state?.id === id ? state : undefined
  if (current?.error)
    return (
      <div className="rk-lib-notice">
        <p className="rk-lib-notice-title">{current.error}</p>
        <Button size="small" variant="quiet" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    )
  const parsed = current?.value
  if (!parsed)
    return (
      <p className="rk-lib-note" aria-live="polite">
        Opening…
      </p>
    )
  if (parsed.kind === 'document') {
    if (!parsed.blocks.some((b) => b.type === 'table' || b.text.trim()))
      return <p className="rk-lib-note">This document is empty.</p>
    return (
      <div className="rk-lib-md rk-lib-office">
        {parsed.blocks.map((b, i) =>
          b.type === 'table' ? (
            <Grid key={i} rows={b.rows} />
          ) : b.type === 'heading' ? (
            b.level === 1 ? (
              <h2 key={i}>{b.text}</h2>
            ) : b.level === 2 ? (
              <h3 key={i}>{b.text}</h3>
            ) : (
              <h4 key={i}>{b.text}</h4>
            )
          ) : (
            <p key={i}>{b.text || ' '}</p>
          ),
        )}
      </div>
    )
  }
  if (parsed.kind === 'sheet') {
    if (!parsed.sheets.length) return <p className="rk-lib-note">This workbook is empty.</p>
    const selected = parsed.sheets[Math.min(tab, parsed.sheets.length - 1)]
    return (
      <div className="rk-lib-office">
        {parsed.sheets.length > 1 && (
          <div className="rk-lib-modes rk-lib-office-tabs" role="group" aria-label="Sheets">
            {parsed.sheets.map((s, i) => (
              <Button
                key={i}
                size="small"
                variant="quiet"
                aria-pressed={s === selected}
                onClick={() => setTab(i)}
              >
                {s.name}
              </Button>
            ))}
          </div>
        )}
        <Grid rows={selected.rows} />
      </div>
    )
  }
  if (!parsed.slides.length) return <p className="rk-lib-note">This presentation has no slides.</p>
  return (
    <ol className="rk-lib-office rk-lib-slides">
      {parsed.slides.map((lines, i) => (
        <li key={i} aria-label={'Slide ' + (i + 1)}>
          <span className="rk-lib-note">Slide {i + 1}</span>
          {lines.length ? (
            <>
              <strong>{lines[0]}</strong>
              {lines.slice(1).map((line, j) => (
                <p key={j}>{line}</p>
              ))}
            </>
          ) : (
            <p className="rk-lib-note">No text on this slide.</p>
          )}
        </li>
      ))}
    </ol>
  )
}
