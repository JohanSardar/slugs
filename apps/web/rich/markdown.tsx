import MarkdownIt from 'markdown-it'
import type { Token } from 'markdown-it'
import { Check, Copy } from 'lucide-react'
import {
  createElement,
  Fragment,
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { IconButton } from '@ghoul/ui'

// Raw HTML stays text. markdown-it's link validation already refuses javascript:, vbscript:,
// file: and non-image data: URLs, and React escapes every string we render. The typographer
// stays off so text such as `--soft` reaches the reader exactly as written.
const md = new MarkdownIt('default', { html: false, linkify: true })

type Branch = { token: Token | null; children: ReactNode[] }

const task = /^\[([ xX])\][ \t]+/

/** Parses Markdown and marks GitHub-style task items, removing their `[ ]` or `[x]` prefix. */
function parse(body: string) {
  const tokens = md.parse(body, {})
  tokens.forEach((token, index) => {
    const text = tokens[index + 2]
    if (token.type !== 'list_item_open' || text?.type !== 'inline') return
    const first = text.children?.[0]
    const match = first?.type === 'text' && first.content.match(task)
    if (!first || !match) return
    first.content = first.content.slice(match[0].length)
    text.content = text.content.slice(match[0].length)
    const words = text.children!.filter((c) => c.type === 'text' || c.type === 'code_inline')
    token.meta = {
      done: match[1] !== ' ',
      label: words
        .map((c) => c.content)
        .join('')
        .trim(),
    }
  })
  return tokens
}

const external = (href: string) => /^https?:/i.test(href)
const attr = (token: Token, name: string) => {
  const value = token.attrGet(name)
  return value == null ? undefined : String(value)
}

function align(token: Token) {
  const style = attr(token, 'style')
  const value = style?.match(/text-align:\s*(left|right|center)/)?.[1]
  return value ? { textAlign: value as 'left' | 'right' | 'center' } : undefined
}

/** Renders a run of plain text, such as to link names. Never called for links, images or code. */
export type RenderText = (text: string) => ReactNode

function inline(tokens: Token[], renderText?: RenderText): ReactNode[] {
  const root: Branch = { token: null, children: [] }
  const stack = [root]
  tokens.forEach((token, key) => {
    const top = stack[stack.length - 1]
    if (token.nesting === 1) {
      stack.push({ token, children: [] })
      return
    }
    if (token.nesting === -1) {
      const branch = stack.pop()!
      const open = branch.token!
      const parent = stack[stack.length - 1]
      if (open.type === 'link_open') {
        const href = attr(open, 'href') ?? ''
        parent.children.push(
          <a
            key={key}
            href={href}
            title={attr(open, 'title')}
            {...(external(href)
              ? { target: '_blank', rel: 'noopener noreferrer nofollow' }
              : undefined)}
          >
            {branch.children}
          </a>,
        )
      } else {
        parent.children.push(createElement(open.tag, { key }, branch.children))
      }
      return
    }
    if (token.type === 'text' || token.type === 'html_inline') {
      const plain =
        renderText && token.type === 'text' && !stack.some((b) => b.token?.type === 'link_open')
      top.children.push(
        plain ? <Fragment key={key}>{renderText(token.content)}</Fragment> : token.content,
      )
    } else if (token.type === 'code_inline')
      top.children.push(<code key={key}>{token.content}</code>)
    else if (token.type === 'softbreak') top.children.push('\n')
    else if (token.type === 'hardbreak') top.children.push(<br key={key} />)
    else if (token.type === 'image')
      top.children.push(
        <img
          key={key}
          src={attr(token, 'src')}
          alt={token.content}
          title={attr(token, 'title')}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
        />,
      )
  })
  return root.children
}

function blocks(tokens: Token[], renderText?: RenderText): ReactNode[] {
  const root: Branch = { token: null, children: [] }
  const stack = [root]
  tokens.forEach((token, key) => {
    const top = stack[stack.length - 1]
    if (token.nesting === 1) {
      stack.push({ token, children: [] })
      return
    }
    if (token.nesting === -1) {
      const branch = stack.pop()!
      const open = branch.token!
      const parent = stack[stack.length - 1]
      parent.children.push(element(open, branch.children, key))
      return
    }
    if (token.type === 'inline') top.children.push(...inline(token.children ?? [], renderText))
    else if (token.type === 'fence' || token.type === 'code_block')
      top.children.push(
        <CodeBlock key={key} code={token.content} lang={token.info.trim().split(/\s+/)[0]} />,
      )
    else if (token.type === 'hr') top.children.push(<hr key={key} />)
    else if (token.type === 'html_block') top.children.push(<p key={key}>{token.content}</p>)
  })
  return root.children
}

// In a narrow topic, let the widest column wrap first if doing so keeps
// the other columns intact without adding rows of text or horizontal scroll.
function ProseTable({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null)
  useLayoutEffect(() => {
    const table = ref.current!
    const region = table.parentElement!
    if (!table.closest('.rk-chat[data-topic]')) return
    const columns = Array.from(table.rows[0]?.cells ?? [])
    const reset = () => columns.forEach((cell) => cell.style.removeProperty('min-width'))
    const measure = () => {
      reset()
      const width = region.clientWidth
      const height = table.offsetHeight
      if (!width || table.offsetWidth > width) return
      table.style.width = 'max-content'
      const preferred = columns.map((cell) => cell.getBoundingClientRect().width)
      const fits = table.offsetWidth <= width
      table.style.removeProperty('width')
      if (fits) return
      const widest = Math.max(...preferred)
      columns.forEach((cell, i) => {
        if (preferred[i] < widest) cell.style.minWidth = preferred[i] + 'px'
      })
      if (table.offsetWidth > width || table.offsetHeight > height) reset()
    }
    const fit = () => {
      // The unwrapped measurement can briefly shorten the scrollable chat
      // and clamp its scrollTop. Preserve the space until layout is final.
      region.style.minHeight = region.getBoundingClientRect().height + 'px'
      measure()
      region.style.removeProperty('min-height')
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(region)
    return () => {
      observer.disconnect()
      reset()
    }
  }, [children])
  return (
    <div className="rk-md-table" role="region" aria-label="Table" tabIndex={0}>
      <table ref={ref}>{children}</table>
    </div>
  )
}

function element(open: Token, children: ReactNode[], key: number): ReactNode {
  switch (open.type) {
    case 'paragraph_open':
      // Tight list items hide their paragraph wrapper.
      return open.hidden ? children : <p key={key}>{children}</p>
    case 'heading_open': {
      // Message headings sit below the conversation's own headings.
      const level = Number(open.tag.slice(1))
      return createElement('h' + Math.min(level + 2, 6), { key, 'data-level': level }, children)
    }
    case 'list_item_open': {
      const item = open.meta as { done: boolean; label: string } | null
      if (!item) return <li key={key}>{children}</li>
      return (
        <li key={key} className="rk-md-task" data-done={item.done || undefined}>
          <input type="checkbox" checked={item.done} disabled aria-label={item.label} />
          <div>{children}</div>
        </li>
      )
    }
    case 'ordered_list_open': {
      const start = Number(attr(open, 'start') ?? 1)
      return (
        <ol key={key} start={start === 1 ? undefined : start}>
          {children}
        </ol>
      )
    }
    case 'table_open':
      return <ProseTable key={key}>{children}</ProseTable>
    case 'th_open':
      return (
        <th key={key} scope="col" style={align(open)}>
          {children}
        </th>
      )
    case 'td_open':
      return (
        <td key={key} style={align(open)}>
          {children}
        </td>
      )
    default:
      return createElement(open.tag, { key }, children)
  }
}

export function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const text = code.replace(/\n$/, '')
  const copy = () => {
    window.clearTimeout(timer.current)
    const done = (next: 'copied' | 'failed') => {
      setState(next)
      timer.current = window.setTimeout(() => setState('idle'), 1600)
    }
    if (!navigator.clipboard) return done('failed')
    navigator.clipboard.writeText(text).then(
      () => done('copied'),
      () => done('failed'),
    )
  }
  return (
    <figure className="rk-md-code" data-state={state}>
      <figcaption>
        <span>{lang}</span>
        <span className="rk-md-copied" role="status">
          {state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : ''}
        </span>
        <IconButton label="Copy code" variant="quiet" size="small" onClick={copy}>
          {state === 'copied' ? <Check size={15} /> : <Copy size={15} />}
        </IconButton>
      </figcaption>
      <pre tabIndex={0} aria-label={lang ? lang + ' code' : 'Code'}>
        <code>{text}</code>
      </pre>
    </figure>
  )
}

/** Inline Markdown only: emphasis, code and links. Used inside table cells and short details. */
export function InlineMarkdown({ text, renderText }: { text: string; renderText?: RenderText }) {
  return <>{inline(md.parseInline(text, {})[0]?.children ?? [], renderText)}</>
}

/** Visible text for a reply preview, without links, nested controls or generated markup. */
export function summaryText(body?: string) {
  if (!body) return ''
  return parse(body)
    .map((t) =>
      t.type === 'inline'
        ? t.children
            ?.map((part) =>
              part.type === 'softbreak' || part.type === 'hardbreak' ? ' ' : part.content,
            )
            .join('')
        : t.content,
    )
    .filter(Boolean)
    .join(' ')
}
export const Markdown = memo(function Markdown({
  body,
  renderText,
}: {
  body: string
  renderText?: RenderText
}) {
  return <div className="rk-md">{blocks(parse(body), renderText)}</div>
})
