import { z } from 'zod'
import { ConnectorError } from './http.ts'

const invalid = () =>
  new ConnectorError('Gmail did not return valid reply headers. Check the original message.', 409)
const message = z.object({
  id: z.string(),
  threadId: z.string().min(1),
  payload: z.object({ headers: z.array(z.object({ name: z.string(), value: z.string() })) }),
})

// RFC 2822 §3.6.4. Only message identifiers enter the new headers, never
// provider-supplied field names, comments, arbitrary lines or addresses.
const atom = "[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+"
const dotAtom = atom + '(?:\\.' + atom + ')*'
const quoted = String.raw`"(?:[\x21\x23-\x5b\x5d-\x7e]|\\[\t\x20-\x7e])*"`
const literal = String.raw`\[(?:[\x21-\x5a\x5e-\x7e]|\\[\t\x20-\x7e])*\]`
const identifier = new RegExp(
  '<(?:' + dotAtom + '|' + quoted + ')@(?:' + dotAtom + '|' + literal + ')>',
  'y',
)
function ids(value: string) {
  const result = []
  let depth = 0
  for (let i = 0; i < value.length;) {
    const char = value[i]
    if (char === '(') depth++
    else if (depth) {
      if (char === ')') depth--
      else if (char === '\\') i++
    } else if (char !== ' ' && char !== '\t') {
      identifier.lastIndex = i
      const id = identifier.exec(value)?.[0]
      // A folded field line must fit the identifier and one leading space.
      if (!id || id.length + 1 > 998) throw invalid()
      result.push(id)
      i += id.length
      continue
    }
    i++
  }
  if (depth || !result.length) throw invalid()
  return result
}

// Gmail can return decoded text or RFC 2047 encoded words. Only unfold
// and decode transport syntax. Keep prefixes, case and spacing unchanged.
function subjectText(value: string) {
  const words = value.split(/([ \t]+)/)
  let encoded = false
  for (let i = 0; i < words.length; i += 2) {
    const match = /^=\?([^?\s]+)\?([bq])\?([!-~]+)\?=$/i.exec(words[i])
    if (!match) {
      encoded = false
      continue
    }
    const [, charset, mode, data] = match
    const base64 = mode.toLowerCase() === 'b'
    const bytes = base64
      ? Buffer.from(data, 'base64')
      : Buffer.from(
          data
            .replaceAll('_', ' ')
            .replace(/=([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
          'latin1',
        )
    // Buffer's permissive decoder can silently turn a broken word into
    // an empty subject. Require a complete transfer encoding.
    if (base64 ? bytes.toString('base64') !== data : /\?|=(?![\da-f]{2})/i.test(data))
      throw invalid()
    try {
      words[i] = new TextDecoder(charset, { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch {
      throw invalid()
    }
    if (encoded) words[i - 1] = ''
    encoded = true
  }
  const subject = words.join('')
  if (/[\u0000\r\n]/.test(subject)) throw invalid()
  return subject
}

export function replyTo(data: unknown, messageId: string, subject?: string) {
  const { data: original } = message.safeParse(data)
  if (!original || original.id !== messageId) throw invalid()
  const { headers } = original.payload
  function header(name: string) {
    const matches = headers.filter((h) => h.name.toLowerCase() === name)
    if (matches.length > 1) throw invalid()
    const value = matches[0]?.value.replace(/\r\n(?=[ \t])/g, '')
    if (value !== undefined && /[\u0000\r\n]/.test(value)) throw invalid()
    return value
  }
  const raw = header('subject')
  const actual = raw === undefined ? null : subjectText(raw)
  if (subject !== undefined && subject !== actual && subject !== raw)
    throw new ConnectorError(
      'The subject differs from the Gmail message. Omit subject to keep the original, or use its exact subject without adding or removing a prefix.',
      409,
    )
  const parent = ids(header('message-id') ?? '')
  if (parent.length !== 1) throw invalid()
  const refs = header('references')
  const prior = refs === undefined ? header('in-reply-to') : undefined
  const ancestors = prior === undefined ? [] : ids(prior)
  const references = refs !== undefined ? ids(refs) : ancestors.length === 1 ? ancestors : []
  return {
    messageId,
    threadId: original.threadId,
    subject: actual,
    inReplyTo: parent[0],
    references: [...references, parent[0]],
  }
}
export type Reply = ReturnType<typeof replyTo>
