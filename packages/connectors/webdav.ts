import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom'
import { z } from 'zod'
import { ReviewRequired } from '../access/handoff.ts'
import { ConnectorError, send } from './http.ts'
import type { Capability, Connection, Transfers } from './index.ts'

const path = z
  .string()
  .min(1)
  .describe('Literal path relative to this collection, e.g. Notes/May.txt.')
const search = z.strictObject({ path: path.optional(), q: z.string().optional() })
const read = z.strictObject({ path, saveToLibrary: z.boolean().optional() })
// RFC 9110 §8.8.3. A replacement must identify one strong entity tag.
const strongTag = /^"[\x21\x23-\x7e\x80-\xff]*"$/
const upload = z.strictObject({
  path,
  source: z.strictObject({ file: z.string().min(1), version: z.int().positive() }),
  etag: z.string().regex(strongTag).optional(),
})

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const args = schema.safeParse(input)
  if (!args.success)
    throw new ConnectorError('Invalid WebDAV arguments. Check the tool schema.', 400)
  return args.data
}

// HTTP Basic, sealed as one opaque credential by the existing account vault.
export function webdavToken(user: string, password: string) {
  if (!user || user.includes(':') || !password || /[\x00-\x1f\x7f]/.test(user + password))
    throw new ConnectorError(
      'Enter a WebDAV username and app password. Usernames cannot contain a colon.',
      400,
    )
  return Buffer.from(user + ':' + password).toString('base64')
}
export function webdavUser(token: string) {
  return Buffer.from(token, 'base64').toString().split(':', 1)[0]
}

const invalidPath = () =>
  new ConnectorError('Use a path inside the WebDAV collection, without . or .. segments.', 400)
function segment(value: string) {
  if (!value || value === '.' || value === '..' || /[/\\\0]/.test(value) || !value.isWellFormed())
    throw invalidPath()
  return value
}
export function webdavUpload(input: unknown) {
  const args = parse(upload, input)
  args.path.split('/').forEach(segment)
  return args
}
function segments(url: URL) {
  const raw = url.pathname.slice(1).replace(/\/$/, '')
  try {
    return raw ? raw.split('/').map((s) => segment(decodeURIComponent(s))) : []
  } catch {
    throw invalidPath()
  }
}

function destination(connection: Connection, path: string, folder: boolean) {
  const url = new URL(connection.url!)
  if (url.search || url.hash || url.password || url.username) throw invalidPath()
  segments(url)
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  const local = process.env.RINKIE_LOCAL_WEBDAV_URLS?.split(',').some(
    (entry) => entry.trim() === url.href,
  )
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    throw new ConnectorError('Use HTTPS or an explicitly configured local WebDAV collection.', 400)
  if (path) {
    const children = path.split('/').map((part) => encodeURIComponent(segment(part)))
    url.pathname += children.join('/') + (folder ? '/' : '')
  }
  return { url, local }
}

const uncertain = 'The WebDAV upload may have completed. Check the destination before retrying.'
async function request(connection: Connection, path: string, init: RequestInit) {
  const { token, handoff } = connection
  if (!token) throw new ConnectorError('Reconnect WebDAV with an app password.', 409)
  const { url, local } = destination(connection, path, init.method === 'PROPFIND')
  const headers = new Headers(init.headers)
  headers.set('authorization', 'Basic ' + token)
  const write = init.method === 'PUT'
  let response: Response
  try {
    response = await send(url, undefined, { ...init, headers }, local, handoff)
  } catch (error) {
    if (error instanceof ConnectorError || error instanceof ReviewRequired) throw error
    if (write) throw new ConnectorError(uncertain, 503, true)
    throw new ConnectorError('Could not reach the WebDAV collection or read its response.', 503)
  }
  if (!response.ok) {
    await response.body?.cancel()
    const status = response.status
    if (status === 401)
      throw new ConnectorError(
        'WebDAV rejected the username or app password. Check the account or reconnect.',
        409,
      )
    if (status === 403)
      throw new ConnectorError('WebDAV denied access. Check the account’s folder permissions.', 403)
    if (status === 404) throw new ConnectorError('WebDAV could not find that file or folder.', 404)
    if (write && status === 412)
      throw new ConnectorError(
        'The destination exists or its version changed. Check the current file before uploading.',
        409,
      )
    const unknown = write && status >= 500
    throw new ConnectorError(
      'WebDAV returned HTTP ' + status + '.' + (unknown ? ' ' + uncertain : ''),
      502,
      unknown,
    )
  }
  return { response, url }
}

// Never return Basic credentials reflected by an endpoint in metadata or file contents.
function checkResult(token: string, content: string | Buffer) {
  const raw = Buffer.from(token, 'base64').toString()
  const password = raw.slice(raw.indexOf(':') + 1)
  if (content.includes(token) || content.includes(password))
    throw new ConnectorError('WebDAV returned a credential. Check the server before trying again.')
}

function children(node: Element, name: string) {
  return Array.from(node.children).filter(
    (el) => el.namespaceURI === 'DAV:' && el.localName === name,
  )
}
function child(node: Element, name: string) {
  return children(node, name)[0]
}
function property(node: Element, name: string) {
  return child(node, name)?.textContent ?? undefined
}
const properties =
  '<propfind xmlns="DAV:"><prop><resourcetype/><getetag/><getcontenttype/><getcontentlength/></prop></propfind>'

async function list(connection: Connection, path: string, depth: '0' | '1', signal?: AbortSignal) {
  const { url, response } = await request(connection, path, {
    method: 'PROPFIND',
    signal,
    headers: { depth, 'content-type': 'application/xml; charset=utf-8' },
    body: properties,
  })
  try {
    const xml = await response.text()
    if (response.status !== 207 || xml.includes('<!DOCTYPE')) throw Error()
    const root = new DOMParser({ onError: onWarningStopParsing }).parseFromString(
      xml,
      'application/xml',
    ).documentElement
    if (!root || root.namespaceURI !== 'DAV:' || root.localName !== 'multistatus') throw Error()
    const parent = segments(url)
    const entries = []
    let found = false
    for (const item of children(root, 'response')) {
      const href = property(item, 'href')
      if (!href) throw Error()
      // Only extract a literal child name. Never request a server-supplied href.
      const link = new URL(href, url)
      const parts = segments(link)
      if (
        link.origin !== url.origin ||
        link.username ||
        link.password ||
        link.search ||
        link.hash ||
        parent.some((part, i) => part !== parts[i]) ||
        parts.length > parent.length + 1
      )
        throw Error()
      const props = children(item, 'propstat')
        .filter((s) => property(s, 'status')?.split(' ')[1] === '200')
        .map((s) => child(s, 'prop'))
      const type = props.map((p) => child(p, 'resourcetype')).find(Boolean)
      if (!type) throw Error()
      const folder = !!child(type, 'collection')
      if (parts.length === parent.length) {
        if (!folder) throw Error()
        found = true
        continue
      }
      const name = parts.at(-1)!
      const get = (key: string) =>
        props.map((p) => property(p, key)).find((value) => value !== undefined)
      // WsgiDAV supplies the opaque value without the HTTP quote characters.
      const tag = get('getetag')
      const quoted = '"' + tag + '"'
      const entry = {
        name,
        path: path ? path + '/' + name : name,
        folder,
        etag: tag && strongTag.test(quoted) ? quoted : tag,
        mime: get('getcontenttype'),
        bytes: get('getcontentlength'),
      }
      for (const value of [entry.name, entry.etag, entry.mime, entry.bytes])
        if (value) checkResult(connection.token!, value)
      entries.push(entry)
    }
    if (!found) throw Error()
    return entries
  } catch (error) {
    if (error instanceof ConnectorError) throw error
    throw new ConnectorError(
      'WebDAV did not return a valid folder listing. Check the collection URL and permissions.',
    )
  }
}

export async function discoverWebdav(
  connection: Connection,
  signal?: AbortSignal,
): Promise<Capability[]> {
  await list(connection, '', '0', signal)
  return [
    {
      name: 'webdav_search',
      description:
        'List one folder or search its names for a literal substring q, ignoring case. Omit path for the root. Use the returned relative paths.',
      inputSchema: z.toJSONSchema(search),
      readOnly: true,
    },
    {
      name: 'webdav_read',
      description:
        'Read UTF-8 text. To import any file into the conversation’s Library instead, set saveToLibrary to true. The import returns a file ID and version.',
      inputSchema: z.toJSONSchema(read),
      readOnly: true,
    },
    {
      name: 'webdav_upload',
      description:
        'Create a file from an exact Library source (file ID and version). To replace an existing file supply its current strong, quoted etag from webdav_search.',
      inputSchema: z.toJSONSchema(upload),
      readOnly: false,
    },
  ]
}

export async function invokeWebdav(
  connection: Connection,
  name: string,
  input: unknown,
  signal?: AbortSignal,
  files?: Transfers,
) {
  signal?.throwIfAborted()
  if (name === 'webdav_search') {
    const { path = '', q = '' } = parse(search, input)
    const entries = await list(connection, path, '1', signal)
    return entries.filter((item) => item.name.toLowerCase().includes(q.toLowerCase()))
  }
  if (name === 'webdav_read') {
    const { path, saveToLibrary } = parse(read, input)
    if (saveToLibrary && !files)
      throw new ConnectorError(
        'Ask a Rink in a conversation to import the file to its Library.',
        400,
      )
    const { response } = await request(connection, path, { method: 'GET', signal })
    if (response.status !== 200) {
      await response.body?.cancel()
      throw new ConnectorError('WebDAV did not return a complete file.')
    }
    const bytes = Buffer.from(
      await response.arrayBuffer().catch(() => {
        throw new ConnectorError('WebDAV download was interrupted. Try again.')
      }),
    )
    checkResult(connection.token!, bytes)
    if (saveToLibrary && files) {
      const mime = response.headers.get('content-type') || 'application/octet-stream'
      checkResult(connection.token!, mime)
      return files.receive({ name: path.split('/').at(-1)!, bytes, mime })
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new ConnectorError(
        'This file is not UTF-8. Use saveToLibrary in a conversation to import it.',
        400,
      )
    }
  }
  if (name !== 'webdav_upload' || !files) throw new ConnectorError('Unknown WebDAV operation.', 400)
  const { path, source, etag } = webdavUpload(input)
  const { bytes, mime } = await files.load(source)
  const { response } = await request(connection, path, {
    method: 'PUT',
    signal,
    body: new Uint8Array(bytes),
    headers: { 'content-type': mime, ...(etag ? { 'if-match': etag } : { 'if-none-match': '*' }) },
  })
  await response.body?.cancel()
  if (![200, 201, 204].includes(response.status)) throw new ConnectorError(uncertain, 503, true)
  return { path, source, bytes: bytes.length, saved: true }
}
