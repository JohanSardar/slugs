import { Fragment, memo, type ReactNode } from 'react'
import { parseTree, type Node, type ParseError } from 'jsonc-parser'
import { Disclosure } from '../ghoul/index.ts'

function canonicalNumber(source: string): string | undefined {
  const match = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(source)
  if (!match) return undefined
  const [, sign, integer, fraction = '', exponent = '0'] = match
  const digits = (integer + fraction).replace(/^0+/, '') || '0'
  if (digits === '0') return sign ? '-0' : '0'
  const normalized = digits.replace(/0+$/, '')
  const scale = Number(exponent) - fraction.length + digits.length - normalized.length
  return `${sign}${normalized}e${scale}`
}

// Compare the parsed tree directly so duplicate keys and precise number text
// cannot be lost through JSON.parse or JSON.stringify.
function sameJson(node: Node, source: string, value: unknown): boolean {
  if (node.type === 'array') {
    if (!Array.isArray(value)) return false
    const children = node.children ?? []
    return (
      children.length === value.length &&
      children.every((child, index) => sameJson(child, source, value[index]))
    )
  }
  if (node.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
    const properties = node.children ?? []
    if (properties.length !== Object.keys(value).length) return false
    const seen = new Set<string>()
    return properties.every((property) => {
      const [key, child] = property.children ?? []
      if (!key || !child || typeof key.value !== 'string' || seen.has(key.value)) return false
      seen.add(key.value)
      return (
        Object.hasOwn(value, key.value) &&
        sameJson(child, source, (value as Record<string, unknown>)[key.value])
      )
    })
  }
  if (node.type === 'string') return typeof value === 'string' && node.value === value
  if (node.type === 'number') {
    if (typeof value !== 'number') return false
    const textNumber = canonicalNumber(source.slice(node.offset, node.offset + node.length))
    const valueNumber = canonicalNumber(Object.is(value, -0) ? '-0' : String(value))
    return textNumber !== undefined && textNumber === valueNumber
  }
  if (node.type === 'boolean') return typeof value === 'boolean' && node.value === value
  return node.type === 'null' && value === null
}

// Servers can send records as text, including a document encoded inside a
// record. Use source spans to keep repeated keys and exact numeric values.
function readable(text: string, visit?: (node: Node, source: string) => void): ReactNode {
  const first = text.trimStart()[0]
  if (first !== '[' && first !== '{') return text
  // Escape literal line breaks only inside quoted fields for the parser.
  const source = text.replace(/"(?:[^"\\]|\\.)*"/g, (field) =>
    field.replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t'),
  )
  function render(node: Node): ReactNode {
    visit?.(node, source)
    const { type, offset, length, children } = node
    if (type === 'string' && node.value) return readable(node.value, visit)
    if (!children?.length) return source.slice(offset, offset + length)
    if (type === 'array') {
      return (
        <ol>
          {children.map((entry) => (
            <li key={entry.offset}>{render(entry)}</li>
          ))}
        </ol>
      )
    }
    return (
      <dl>
        {children.map((property) => {
          const [key, value] = property.children!
          return (
            <Fragment key={property.offset}>
              <dt>{key.value || '""'}</dt>
              <dd>{render(value)}</dd>
            </Fragment>
          )
        })}
      </dl>
    )
  }
  try {
    const errors: ParseError[] = []
    const root = parseTree(source, errors, { disallowComments: true })
    return root && !errors.length ? render(root) : text
  } catch {
    return text
  }
}

// Keep provider text inert and retain the complete response for inspection.
export const ReadResult = memo(function ReadResult({ value }: { value: unknown }) {
  const raw = <pre>{JSON.stringify(value, null, 2)}</pre>
  const response =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  const structured = response?.structuredContent
  const blocks: string[] =
    response && Array.isArray(response.content)
      ? response.content
          .filter((item) => item?.type === 'text' && typeof item.text === 'string')
          .map((item) => item.text)
      : structured === undefined
        ? [typeof value === 'string' ? value : JSON.stringify(value)]
        : []
  if (!blocks.some(Boolean) && structured === undefined) return raw

  // Compare only documents we actually render, including JSON inside a field.
  // The same renderer handles empty labels and values in either representation.
  let includeStructured = structured !== undefined
  function compare(node: Node, source: string) {
    if (includeStructured && sameJson(node, source, structured)) includeStructured = false
  }
  const results = blocks.map((text) => readable(text, includeStructured ? compare : undefined))
  if (includeStructured) results.push(readable(JSON.stringify(structured)))
  return (
    <>
      <div className="oa-result">
        {results.map((result, index) => (
          <div key={index}>{result}</div>
        ))}
      </div>
      <Disclosure summary="Full response">{raw}</Disclosure>
    </>
  )
})
