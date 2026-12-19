import { createHash } from 'node:crypto'
import { z } from 'zod'
import { ReviewRequired } from '../access/handoff.ts'
import { authenticationError, ConnectorError, send } from './http.ts'
import type { Capability, Connection, Transfers } from './index.ts'

const graph = 'https://graph.microsoft.com/v1.0'
const text = z.string().min(1)
// IDs can contain punctuation (including ! and commas). Each occupies one segment.
const segment = text.refine(
  (s) => s !== '.' && s !== '..' && !/[/\\\u0000-\u001f\u007f]/.test(s) && s.isWellFormed(),
)
const drive = segment.describe('Drive ID from graph_drives.')
const folder = segment.describe('Folder ID from graph_browse.')
const actions = {
  graph_sites: {
    description:
      'Search work or school SharePoint sites with {"query":"site name"}. Copy the complete site value (hostname and both IDs, with commas) into graph_drives as {"site":"…"}.',
    schema: z.strictObject({ query: text }),
  },
  graph_drives: {
    description:
      'List OneDrive storage with {}. For SharePoint libraries use only {"site":"hostname,site ID,web ID"}, copying the entire site value from graph_sites. Use the chosen drive in graph_browse.',
    schema: z.strictObject({ site: segment.optional() }),
  },
  graph_browse: {
    description:
      'List the root with only {"drive":"drive ID from graph_drives"}. To open a child, use {"drive":"…","folder":"folder ID from the listing"}. Use IDs for both fields.',
    schema: z.strictObject({ drive, folder: folder.optional() }),
  },
  graph_download: {
    description:
      'Import an original OneDrive or SharePoint file into this conversation’s Library. Use {"drive":"…","item":"…","eTag":"…"} from graph_browse. Omit eTag for the current version.',
    schema: z.strictObject({
      drive,
      item: segment,
      eTag: text.optional().describe('Include any quotes from the service.'),
    }),
  },
  graph_upload: {
    description:
      'Create a new file without replacing an existing file. Use {"drive":"…","folder":"…","folderUrl":"…","name":"…","source":{"file":"Library ID","version":1}}. Copy the destination from graph_browse and set the requested Library version.',
    schema: z.strictObject({
      drive,
      folder,
      folderUrl: text.optional().describe('Copy the folderUrl from graph_browse for review.'),
      name: segment.describe('Literal new filename, including extension.'),
      source: z.strictObject({ file: text, version: z.int().positive() }),
    }),
  },
}
function parse<T>(
  { schema, description }: { schema: z.ZodType<T>; description: string },
  value: unknown,
) {
  const result = schema.safeParse(value)
  if (!result.success) {
    const nested = result.error.issues.some(
      (issue) => issue.code === 'unrecognized_keys' && issue.keys.includes('args'),
    )
    const hint = nested
      ? 'Put the fields directly in args. Keep account and tool at the top level. '
      : ''
    throw new ConnectorError(hint + description, 400)
  }
  return result.data
}
export const graphUpload = (value: unknown) => parse(actions.graph_upload, value)

export function graphCatalog(): Capability[] {
  return Object.entries(actions).map(([name, { description, schema }]) => ({
    name,
    description,
    inputSchema: z.toJSONSchema(schema),
    readOnly: name !== 'graph_upload',
  }))
}

const encode = encodeURIComponent
const root = (id: string) => graph + '/drives/' + encode(id)
const itemPath = (id: string, item: string) => root(id) + '/items/' + encode(item)
const invalid = () =>
  new ConnectorError('Microsoft did not return the requested file or folder details.')
const changed = () =>
  new ConnectorError('The Microsoft file changed. Check graph_browse for the current version.', 409)
const unknown = () =>
  new ConnectorError(
    'The Microsoft upload may have completed. Check the destination before trying again.',
    503,
    true,
  )

function data<T>(schema: z.ZodType<T>, raw: unknown) {
  const valid = schema.safeParse(raw)
  if (!valid.success) throw invalid()
  return valid.data
}

const facet = z.object({})
const file = z.object({
  mimeType: text.nullish(),
  hashes: z.object({ sha1Hash: text.nullish(), quickXorHash: text.nullish() }).nullish(),
})
const entry = z.object({
  id: segment,
  name: text,
  eTag: text.nullish(),
  size: z.int().nonnegative().nullish(),
  file: file.nullish(),
  folder: facet.nullish(),
  package: facet.nullish(),
  remoteItem: facet.nullish(),
})
const metadata = entry.extend({
  eTag: text,
  size: z.int().nonnegative(),
  file,
  parentReference: z.object({ driveId: text, id: text }),
  '@microsoft.graph.downloadUrl': text,
})

// OneDrive and SharePoint commonly provide only QuickXorHash. Microsoft rotates
// each byte by 11 bits in a 160-bit block, then XORs the little-endian length.
function quickXor(bytes: Uint8Array) {
  const hash = Buffer.alloc(20)
  hash.writeBigUInt64LE(BigInt(bytes.length), 12)
  for (let i = 0; i < bytes.length; i++) {
    const shift = (i * 11) % 160
    const at = shift >> 3
    hash[at] ^= bytes[i] << (shift % 8)
    hash[(at + 1) % 20] ^= bytes[i] >> (8 - (shift % 8))
  }
  return hash.toString('base64')
}

export async function invokeGraph(
  connection: Connection,
  name: string,
  args: unknown,
  signal?: AbortSignal,
  files?: Transfers,
) {
  const { token, handoff } = connection
  if (!token) throw authenticationError('Microsoft')
  const writing = name === 'graph_upload'
  const services = connection.capabilities?.find((action) => action.name === name)?.services
  function requireService(id: string) {
    if (services && !services.includes(id))
      throw new ConnectorError('This Microsoft location is outside the connected apps.', 403)
  }
  // Files.Read.All can cover both personal and site drives. Check the actual
  // drive even for a direct item reference that skipped graph_drives.
  async function checkDrive(drive: string) {
    if (!services || services.length === 2) return
    const info = await get(root(drive) + '?$select=id,driveType')
    if (info?.id !== drive) throw invalid()
    if (info.driveType === 'documentLibrary') requireService('sharepoint')
    else if (info.driveType === 'personal' || info.driveType === 'business')
      requireService('onedrive')
    else throw invalid()
  }
  let sent = false

  // Only Graph receives the bearer. File URLs come directly from Graph and
  // are short-lived credentials. Never return, cache or log those URLs.
  async function request(path: string, init: RequestInit = {}, signed = false) {
    const url = new URL(path)
    if ((!signed && !url.href.startsWith(graph + '/')) || (token && path.includes(token)))
      throw invalid()
    const write = init.method === 'PUT' || init.method === 'POST'
    const response = await send(
      url,
      signed ? undefined : token,
      { ...init, signal },
      false,
      async (send) => {
        const start = () => {
          send()
          if (write) sent = true
        }
        if (handoff) await handoff(start, !writing || write)
        else start()
      },
    )
    if (response.ok) return response
    await response.body?.cancel()
    const status = response.status
    // An explicit client error on the write is a rejection. Any failure
    // verifying an accepted write must keep the outcome unknown.
    if (write && status >= 400 && status < 500 && status !== 408) sent = false
    if (status === 401 && !signed) throw authenticationError('Microsoft', token)
    if (status === 403 || status === 401)
      throw new ConnectorError(
        'Microsoft denied access. Check the account’s permissions and sign-in.',
        403,
      )
    if (status === 404 && name === 'graph_drives')
      throw new ConnectorError(
        'Microsoft could not find that location. For SharePoint, copy the entire site value from graph_sites, including the hostname and both comma-separated IDs.',
        404,
      )
    if (status === 404)
      throw new ConnectorError(
        name === 'graph_browse'
          ? 'Microsoft could not find that drive or folder. Get the drive ID from graph_drives. Start with graph_browse and {"drive":"…"}, then copy the child’s folder ID from the listing.'
          : 'Microsoft could not find the requested item.',
        404,
      )
    if (write && (status === 409 || status === 412))
      throw new ConnectorError(
        'The Microsoft destination conflicts with an existing item. Check the folder and choose a new name.',
        409,
      )
    throw new ConnectorError('Microsoft returned HTTP ' + status + '.')
  }
  async function get(path: string) {
    const response = await request(path)
    if (response.status !== 200) {
      await response.body?.cancel()
      throw invalid()
    }
    return response.json()
  }
  async function list<T>(path: string, schema: z.ZodType<T>) {
    const values: T[] = []
    const seen = new Set<string>()
    // Follow service-issued continuation URLs in full. Don't reconstruct skip tokens.
    while (path) {
      if (seen.has(path)) throw invalid()
      seen.add(path)
      const page = data(
        z.object({ value: z.array(schema), '@odata.nextLink': text.nullish() }),
        await get(path),
      )
      for (const value of page.value) values.push(value)
      path = page['@odata.nextLink'] ?? ''
    }
    return values
  }

  async function location(drive: string, folder?: string) {
    const path = folder ? itemPath(drive, folder) : root(drive) + '/root'
    const info = data(
      z.object({
        id: segment,
        webUrl: text.nullish(),
        folder: facet,
        parentReference: z.object({ driveId: text.optional() }).nullish(),
      }),
      await get(path + '?$select=id,webUrl,folder,parentReference'),
    )
    if (
      (folder && info.id !== folder) ||
      (info.parentReference?.driveId && info.parentReference.driveId !== drive)
    )
      throw invalid()
    return { drive, folder: info.id, folderUrl: info.webUrl ?? undefined }
  }

  async function fetchFile({ drive, item, eTag }: z.output<typeof actions.graph_download.schema>) {
    const path = itemPath(drive, item)
    const info = data(
      metadata,
      await get(
        path + '?$select=id,name,eTag,size,file,parentReference,@microsoft.graph.downloadUrl',
      ),
    )
    if (info.id !== item || info.parentReference.driveId !== drive) throw invalid()
    if (eTag && eTag !== info.eTag) throw changed()
    const response = await request(info['@microsoft.graph.downloadUrl'], {}, true)
    if (response.status !== 200) {
      await response.body?.cancel()
      throw new ConnectorError('Microsoft did not return a complete file.')
    }
    const bytes = Buffer.from(await response.arrayBuffer())
    const hashes = info.file.hashes
    if (
      bytes.length !== info.size ||
      (hashes?.sha1Hash &&
        hashes.sha1Hash.toLowerCase() !== createHash('sha1').update(bytes).digest('hex')) ||
      (hashes?.quickXorHash && hashes.quickXorHash !== quickXor(bytes))
    )
      throw new ConnectorError('The download did not match Microsoft’s file size or checksum.')
    const after = await get(path + '?$select=id,eTag')
    if (after?.id !== item || after.eTag !== info.eTag) throw changed()
    const mime =
      info.file.mimeType ?? response.headers.get('content-type') ?? 'application/octet-stream'
    return { info, bytes, mime }
  }

  async function create(
    { drive, folder, folderUrl, name, source }: ReturnType<typeof graphUpload>,
    library: Transfers,
  ) {
    const { bytes, mime } = await library.load(source)
    if (folderUrl && (await location(drive, folder)).folderUrl !== folderUrl)
      throw new ConnectorError(
        'The Microsoft folder location changed. Review the current destination.',
        409,
      )
    const path = itemPath(drive, folder) + ':/' + encode(name) + ':/'
    // Microsoft recommends 10 MiB fragments (a multiple of 320 KiB).
    const chunk = 10 * 1024 * 1024
    let response: Response
    if (bytes.length <= chunk) {
      response = await request(path + 'content?@microsoft.graph.conflictBehavior=fail', {
        method: 'PUT',
        headers: { 'content-type': mime },
        body: new Uint8Array(bytes),
      })
    } else {
      const session = await request(path + 'createUploadSession', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'fail', name } }),
      })
      const { uploadUrl } = data(z.object({ uploadUrl: text }), await session.json())
      for (let start = 0; ; start += chunk) {
        const end = Math.min(start + chunk, bytes.length)
        response = await request(
          uploadUrl,
          {
            method: 'PUT',
            headers: {
              'content-length': String(end - start),
              'content-range': 'bytes ' + start + '-' + (end - 1) + '/' + bytes.length,
            },
            body: new Uint8Array(bytes.subarray(start, end)),
          },
          true,
        )
        if (end === bytes.length) break
        if (response.status !== 202) {
          await response.body?.cancel()
          throw unknown()
        }
        const ranges = (await response.json())?.nextExpectedRanges
        if (
          !Array.isArray(ranges) ||
          (ranges[0] !== end + '-' && ranges[0] !== end + '-' + (bytes.length - 1))
        )
          throw unknown()
      }
    }
    // A successful HTTP status alone cannot prove where the bytes landed.
    if (response.status !== 200 && response.status !== 201) {
      await response.body?.cancel()
      throw unknown()
    }
    const saved = data(
      entry.extend({
        file,
        size: z.int().nonnegative(),
        parentReference: z.object({ driveId: text, id: text }).nullish(),
      }),
      await response.json(),
    )
    const matches = (result: typeof saved) =>
      result.name === name &&
      result.size === bytes.length &&
      (!result.parentReference ||
        (result.parentReference.driveId === drive && result.parentReference.id === folder))
    if (!matches(saved)) throw unknown()
    const verified = await fetchFile({ drive, item: saved.id, eTag: saved.eTag ?? undefined })
    if (!matches(verified.info) || !verified.bytes.equals(bytes)) throw unknown()
    return {
      saved: true,
      drive,
      folder,
      item: saved.id,
      name,
      eTag: verified.info.eTag,
      source,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    }
  }

  try {
    if (name === 'graph_sites') {
      const { query } = parse(actions.graph_sites, args)
      const sites = await list(
        graph + '/sites?search=' + encode(query),
        z.object({
          id: segment,
          displayName: text.nullish(),
          name: z.string().nullish(),
          webUrl: text.nullish(),
        }),
      )
      return sites.map(({ id, ...site }) => ({ site: id, ...site }))
    }
    if (name === 'graph_drives') {
      const { site } = parse(actions.graph_drives, args)
      requireService(site ? 'sharepoint' : 'onedrive')
      const path = site ? '/sites/' + encode(site) : '/me'
      const drives = await list(
        graph + path + '/drives?$select=id,name,driveType,webUrl',
        z.object({ id: segment, name: text, driveType: text, webUrl: text.nullish() }),
      )
      return drives.map(({ id, ...drive }) => ({ drive: id, ...drive }))
    }
    if (name === 'graph_browse') {
      const { drive, folder } = parse(actions.graph_browse, args)
      await checkDrive(drive)
      const here = await location(drive, folder)
      const path =
        itemPath(drive, here.folder) +
        '/children?$select=id,name,eTag,size,file,folder,package,remoteItem'
      const items = (await list(path, entry)).map(
        ({ id, name, size, eTag, file, folder, package: pkg, remoteItem }) => ({
          ...(folder ? { folder: id } : { item: id }),
          name,
          size,
          eTag,
          mime: file?.mimeType,
          kind: remoteItem
            ? 'remote'
            : file
              ? 'file'
              : folder
                ? 'folder'
                : pkg
                  ? 'package'
                  : 'item',
        }),
      )
      return { ...here, items }
    }
    if (name === 'graph_upload' || name === 'graph_download') {
      if (!files)
        throw new ConnectorError('Ask a Rink in a conversation to transfer a Library file.', 400)
      if (writing) {
        const upload = graphUpload(args)
        await checkDrive(upload.drive)
        return await create(upload, files)
      }
      const input = parse(actions.graph_download, args)
      await checkDrive(input.drive)
      const { info, bytes, mime } = await fetchFile(input)
      files.receive({ name: info.name, bytes, mime })
      return {
        drive: input.drive,
        item: info.id,
        eTag: info.eTag,
        name: info.name,
        mime,
        bytes: bytes.length,
      }
    }
    throw new ConnectorError('Unknown Microsoft action.', 400)
  } catch (error) {
    if (sent) throw unknown()
    if (error instanceof ConnectorError || error instanceof ReviewRequired) throw error
    throw new ConnectorError(
      'Could not read the Microsoft response. Check the connection and permissions.',
      503,
    )
  }
}
