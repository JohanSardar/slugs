// Minimal SMTP submission client (RFC 5321, 3207, 4954). smtps:// uses implicit TLS.
// smtp:// upgrades with STARTTLS. Plain text is allowed only to a loopback relay.
import { connect as tcp, isIP, type Socket } from 'node:net'
import { connect as tls, type TLSSocket } from 'node:tls'
import { Problem, NotSent } from '../db/index.ts'

export type Mail = {
  from: string
  to: string[]
  subject: string
  text: string
  messageId: string
  inReplyTo?: string
  references?: string[]
}

const header = (v: string) => {
  if (/[\r\n]/.test(v))
    throw new NotSent('Email headers cannot contain line breaks. Nothing was sent.')
  return v
}
const address = (v: string) => {
  if (!/^[^\s<>@]+@[^\s<>@]+$/.test(v))
    throw new NotSent('Invalid email address: ' + v + '. Nothing was sent.')
  return v
}
// RFC 2047 encoded-word for non-ASCII subjects.
const encoded = (v: string) =>
  /^[\x20-\x7e]*$/.test(v) ? v : '=?UTF-8?B?' + Buffer.from(v).toString('base64') + '?='

export function message(mail: Mail, date = new Date()) {
  const lines = [
    'From: ' + address(header(mail.from)),
    'To: ' + mail.to.map((t) => address(header(t))).join(', '),
    'Subject: ' + encoded(header(mail.subject)),
    'Date: ' + date.toUTCString().replace('GMT', '+0000'),
    'Message-ID: ' + header(mail.messageId),
    ...(mail.inReplyTo ? ['In-Reply-To: ' + header(mail.inReplyTo)] : []),
    ...(mail.references?.length ? ['References: ' + mail.references.map(header).join(' ')] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...(Buffer.from(mail.text)
      .toString('base64')
      .match(/.{1,76}/g) ?? []),
  ]
  return lines.join('\r\n') + '\r\n'
}

class Session {
  socket: Socket | TLSSocket
  buffer = ''
  waiting?: (line: { code: number; text: string }) => void
  failed?: (error: Error) => void
  lines: string[] = []
  constructor(socket: Socket | TLSSocket) {
    this.socket = socket
    this.attach()
  }
  attach() {
    this.socket.setEncoding('utf8')
    this.socket.on('data', (chunk: string) => {
      this.buffer += chunk
      let i
      while ((i = this.buffer.indexOf('\r\n')) >= 0) {
        const line = this.buffer.slice(0, i)
        this.buffer = this.buffer.slice(i + 2)
        this.lines.push(line.slice(4))
        // A hyphen after the code continues a multi-line reply.
        if (line[3] !== '-') {
          const text = this.lines.join('\n')
          this.lines = []
          this.waiting?.({ code: Number(line.slice(0, 3)), text })
        }
      }
    })
    this.socket.on('error', (error) => this.failed?.(error))
    this.socket.on('close', () => this.failed?.(new Error('closed')))
  }
  reply(expect: number[]) {
    return new Promise<string>((resolve, reject) => {
      this.failed = reject
      this.waiting = ({ code, text }) => {
        this.waiting = undefined
        if (expect.includes(code)) resolve(text)
        else reject(new SmtpRejected(code, text))
      }
    })
  }
  send(line: string, expect: number[]) {
    const reply = this.reply(expect)
    this.socket.write(line + '\r\n')
    return reply
  }
}
class SmtpRejected extends Error {
  code: number
  constructor(code: number, text: string) {
    super(text)
    this.code = code
  }
}

const loopback = (host: string) =>
  host === 'localhost' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'))

function open(url: URL, signal?: AbortSignal) {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const port = Number(url.port || (url.protocol === 'smtps:' ? 465 : 587))
  return new Promise<Socket | TLSSocket>((resolve, reject) => {
    const socket =
      url.protocol === 'smtps:'
        ? tls({ host, port, servername: isIP(host) ? undefined : host }, () => resolve(socket))
        : tcp({ host, port }, () => resolve(socket))
    socket.once('error', reject)
    signal?.addEventListener('abort', () => socket.destroy(), { once: true })
  })
}

/** Sends one message. Errors say whether the server may have accepted it. */
export async function sendMail(server: string, mail: Mail, signal?: AbortSignal) {
  const url = new URL(server)
  if (url.protocol !== 'smtp:' && url.protocol !== 'smtps:')
    throw new NotSent('RINKIE_SMTP_URL must start with smtp:// or smtps://. Nothing was sent.', 503)
  const data = message(mail)
  let session: Session | undefined
  let committed = false
  try {
    session = new Session(await open(url, signal))
    await session.reply([220])
    const name = 'rinkie.local'
    let features = await session.send('EHLO ' + name, [250])
    if (url.protocol === 'smtp:') {
      const host = url.hostname.replace(/^\[|\]$/g, '')
      if (/^STARTTLS$/im.test(features)) {
        await session.send('STARTTLS', [220])
        const plain = session.socket
        plain.removeAllListeners('data')
        const secure = await new Promise<TLSSocket>((resolve, reject) => {
          const s = tls({ socket: plain, servername: isIP(host) ? undefined : host }, () =>
            resolve(s),
          )
          s.once('error', reject)
        })
        session = new Session(secure)
        features = await session.send('EHLO ' + name, [250])
      } else if (!loopback(host))
        throw new NotSent('The SMTP server does not offer STARTTLS. Nothing was sent.', 502)
    }
    if (url.username) {
      if (!/^AUTH\b.*\bPLAIN\b/im.test(features))
        throw new NotSent('The SMTP server does not accept AUTH PLAIN. Nothing was sent.', 502)
      const token = Buffer.from(
        '\0' + decodeURIComponent(url.username) + '\0' + decodeURIComponent(url.password),
      ).toString('base64')
      await session.send('AUTH PLAIN ' + token, [235])
    }
    await session.send('MAIL FROM:<' + mail.from + '>', [250])
    for (const to of mail.to) await session.send('RCPT TO:<' + to + '>', [250, 251])
    await session.send('DATA', [354])
    committed = true
    // Dot-stuffing: base64 bodies never start a line with a dot, headers can't either.
    const response = await session.send(data + '.', [250])
    session.send('QUIT', [221]).catch(() => {})
    return { accepted: mail.to, response }
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof Problem) throw error
    if (error instanceof SmtpRejected && !committed)
      throw new NotSent(
        'The mail server refused the message (' + error.code + '). Nothing was sent.',
        502,
      )
    if (error instanceof SmtpRejected)
      throw new Problem('The mail server rejected the message (' + error.code + ').', 502)
    if (!committed) throw new NotSent('The mail server was unreachable. Nothing was sent.', 503)
    throw new Problem(
      'The mail server did not confirm delivery. Check before resending.',
      503,
      true,
    )
  } finally {
    session?.socket.destroy()
  }
}
