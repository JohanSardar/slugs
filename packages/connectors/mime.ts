import { randomUUID } from 'node:crypto'
import { ConnectorError } from './http.ts'
import type { Incoming } from './index.ts'
import type { Reply } from './gmail-reply.ts'

// RFC 2231 continuations keep long and non-ASCII names on folded lines.
// Split between characters, never in the middle of a percent escape.
function filename(name: string) {
  const parts = ["UTF-8''"]
  for (const char of name) {
    const encoded = encodeURIComponent(char).replace(
      /['()*]/g,
      (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
    )
    if (parts.at(-1)!.length + encoded.length > 60) parts.push('')
    parts[parts.length - 1] += encoded
  }
  return parts
    .map((part, i) => 'filename' + (parts.length > 1 ? '*' + i : '') + '*=' + part)
    .join(';\r\n ')
}

// RFC 2045 base64 lines are at most 76 characters. '-' can never appear
// in these bodies, so even untrusted data cannot create a MIME boundary.
function content(bytes: Uint8Array) {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    .toString('base64')
    .replace(/.{76}(?=.)/g, '$&\r\n')
}

// Attach the original bytes, even for whole messages or multipart archives.
// Base64 on composite bodies is not interoperable (RFC 2045 §6.4, RFC 2046
// §§4.5.1 and 5.2.1). Treat them as opaque files and retain the Library type.
export function attachmentType(mime: string) {
  if (/[\r\n]/.test(mime)) throw new ConnectorError('Invalid attachment MIME type.', 400)
  return /^(message|multipart)\//i.test(mime)
    ? { mime: 'application/octet-stream', libraryMime: mime }
    : { mime }
}

export function rawMail(
  { to, subject, body }: { to: string; subject: string | null; body: string },
  files: Incoming[],
  reply?: Reply,
) {
  // RFC 2047 encoded words must each contain complete UTF-8 characters.
  const parts = ['']
  for (const char of subject ?? '') {
    if (Buffer.byteLength(parts.at(-1)! + char) > 45) parts.push('')
    parts[parts.length - 1] += char
  }
  const lines = ['To: ' + to]
  if (subject !== null)
    lines.push(
      'Subject:' +
        (subject
          ? ' ' +
            parts
              .map((part) => '=?UTF-8?B?' + Buffer.from(part).toString('base64') + '?=')
              .join('\r\n ')
          : ''),
    )
  if (reply) {
    lines.push(
      'In-Reply-To:\r\n ' + reply.inReplyTo,
      'References:\r\n ' + reply.references.join('\r\n '),
    )
  }
  lines.push('MIME-Version: 1.0')
  const boundary = 'rinkie-' + randomUUID()
  if (files.length)
    lines.push('Content-Type: multipart/mixed; boundary="' + boundary + '"', '', '--' + boundary)
  lines.push(
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    content(Buffer.from(body)),
  )
  for (const { name, mime, bytes } of files) {
    lines.push(
      '--' + boundary,
      'Content-Type: ' + mime,
      'Content-Disposition: attachment;\r\n ' + filename(name),
      'Content-Transfer-Encoding: base64',
      '',
      content(bytes),
    )
  }
  if (files.length) lines.push('--' + boundary + '--', '')
  return Buffer.from(lines.join('\r\n')).toString('base64url')
}
