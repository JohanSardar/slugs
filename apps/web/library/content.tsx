import { useEffect, useMemo, useRef, useState } from 'react'
import MarkdownIt from 'markdown-it'
import type { Ref } from '../../../packages/contracts/index.ts'
import { describe, filePath } from '../client.ts'
import { diffLines } from '../diff.ts'

// A removed version shouldn't keep its contents alive for the entire session.
const texts = new WeakMap<Ref, Promise<string>>()
const key = (ref: Ref) => ref.file + ':' + ref.version

export async function fetchBytes(ref: Ref) {
  const response = await fetch(filePath(ref), { credentials: 'same-origin' })
  if (!response.ok) {
    const reason = await response.json().catch(() => null)
    throw new Error(reason?.error || 'Could not open this file.')
  }
  return response.arrayBuffer()
}

export function loadText(ref: Ref) {
  let pending = texts.get(ref)
  if (!pending) {
    pending = fetchBytes(ref).then((bytes) => new TextDecoder().decode(bytes))
    pending.catch(() => texts.delete(ref))
    texts.set(ref, pending)
  }
  return pending
}

type Loaded<T> = { value?: T; error?: string; retry(): void }

export function useText(ref: Ref | undefined): Loaded<string> {
  const [state, setState] = useState<{ id: string; value?: string; error?: string }>()
  const [attempt, setAttempt] = useState(0)
  const id = ref ? key(ref) : ''
  useEffect(() => {
    if (!ref) return
    let live = true
    loadText(ref).then(
      (value) => live && setState({ id, value }),
      (cause) => live && setState({ id, error: describe(cause) }),
    )
    return () => {
      live = false
    }
  }, [id, attempt])
  const current = state?.id === id ? state : undefined
  return { value: current?.value, error: current?.error, retry: () => setAttempt((n) => n + 1) }
}

/** An object URL for content the browser must render from memory, such as a PDF. */
export function useObjectUrl(ref: Ref, type: string): Loaded<string> {
  const [state, setState] = useState<{ value?: string; error?: string }>({})
  const [attempt, setAttempt] = useState(0)
  const id = key(ref)
  useEffect(() => {
    let live = true
    let url = ''
    setState({})
    fetchBytes(ref).then(
      (bytes) => {
        if (!live) return
        url = URL.createObjectURL(new Blob([bytes], { type }))
        setState({ value: url })
      },
      (cause) => live && setState({ error: describe(cause) }),
    )
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, type, attempt])
  return { ...state, retry: () => setAttempt((n) => n + 1) }
}

const md = new MarkdownIt({ html: false, linkify: true, typographer: true })
const renderLink = md.renderer.rules.link_open
md.renderer.rules.link_open = (tokens, index, options, env, self) => {
  tokens[index].attrSet('target', '_blank')
  tokens[index].attrSet('rel', 'noopener noreferrer')
  return renderLink
    ? renderLink(tokens, index, options, env, self)
    : self.renderToken(tokens, index, options)
}

const host = (href: string) => {
  try {
    return new URL(href).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * A list whose every item opens with a web link and adds at most a short note is a list
 * of sources. It reads better as rows than as numbered underlined text.
 */
function sources(html: string) {
  const page = document.createElement('template')
  page.innerHTML = html
  // Wide tables scroll on their own, so the page never does.
  for (const table of page.content.querySelectorAll('table')) {
    const box = document.createElement('div')
    box.className = 'rk-lib-scroll'
    table.replaceWith(box)
    box.append(table)
  }
  for (const list of page.content.querySelectorAll('ul, ol')) {
    const items = [...list.children]
    const links = items.map((item) => {
      const inner = item.children.length === 1 && item.firstElementChild?.localName === 'p'
      const body = inner ? item.firstElementChild! : item
      const first = [...body.childNodes].find((node) => node.textContent?.trim())
      return first instanceof HTMLAnchorElement &&
        body.querySelectorAll('a').length === 1 &&
        !body.querySelector('ul, ol') &&
        /^https?:/.test(first.href)
        ? { link: first, note: body.textContent!.trim().slice(first.textContent!.trim().length) }
        : null
    })
    if (items.length < 2 || !links.every((item) => item && item.note.length <= 160)) continue
    list.className = 'rk-lib-sources'
    items.forEach((item, i) => {
      const { link, note } = links[i]!
      const site = host(link.href)
      const title = link.textContent!.trim()
      const name = document.createElement('span')
      name.textContent = title
      const detail = document.createElement('small')
      detail.textContent = [title.includes(site) ? '' : site, note.replace(/^[\s:.,;–—-]+/, '')]
        .filter(Boolean)
        .join(' · ')
      link.replaceChildren(name, ...(detail.textContent ? [detail] : []))
      item.replaceChildren(link)
    })
  }
  return page.innerHTML
}

export function Markdown({ text, pickable }: { text: string; pickable?: boolean }) {
  const html = useMemo(() => sources(md.render(text)), [text])
  const page = useRef<HTMLDivElement>(null)
  // While commenting, each part of the page can be reached and chosen from the keyboard.
  useEffect(() => {
    if (!pickable) return
    const parts = [...page.current!.querySelectorAll<HTMLElement>(':scope > *, li, tr')]
    for (const part of parts) part.tabIndex = 0
    return () => {
      for (const part of parts) part.removeAttribute('tabindex')
    }
  }, [pickable, html])
  return <div ref={page} className="rk-lib-md" dangerouslySetInnerHTML={{ __html: html }} />
}

function parseTable(text: string, separator: string) {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"' && field === '') quoted = true
    else if (c === separator) {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

export function Table({ text, tab }: { text: string; tab: boolean }) {
  const rows = useMemo(() => parseTable(text, tab ? '\t' : ','), [text, tab])
  if (!rows.length) return <p className="rk-lib-note">This table is empty.</p>
  const [head, ...body] = rows
  return (
    <div className="rk-lib-table">
      <table>
        <thead>
          <tr>
            {head.map((cell, i) => (
              <th key={i} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, r) => (
            <tr key={r}>
              {head.map((_, i) => (
                <td key={i}>{row[i] ?? ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** `wrap` folds long lines for prose; code keeps its lines and scrolls. */
export function Diff({ before, after, wrap }: { before: string; after: string; wrap?: boolean }) {
  const lines = useMemo(() => diffLines(before, after), [before, after])
  const added = lines.filter((l) => l.type === 'add').length
  const removed = lines.filter((l) => l.type === 'remove').length
  return (
    <div className="rk-lib-diff" data-wrap={wrap || undefined}>
      <p className="rk-lib-note">
        {added || removed ? (
          <>
            <span className="rk-lib-added">{added} added</span>
            {' · '}
            <span className="rk-lib-removed">{removed} removed</span>
          </>
        ) : (
          'These versions have the same text.'
        )}
      </p>
      <pre>
        {lines.map((line, i) => (
          <div key={i} className="rk-lib-line" data-type={line.type}>
            <span className="rk-lib-gutter" aria-hidden="true">
              {line.before ?? ''}
            </span>
            <span className="rk-lib-gutter" aria-hidden="true">
              {line.after ?? ''}
            </span>
            <span className="rk-lib-sign">
              {line.type === 'add' ? (
                <span aria-label="Added">+</span>
              ) : line.type === 'remove' ? (
                <span aria-label="Removed">−</span>
              ) : (
                ' '
              )}
            </span>
            <code>{line.text || ' '}</code>
          </div>
        ))}
      </pre>
    </div>
  )
}
