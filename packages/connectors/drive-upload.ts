import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { ConnectorError } from './http.ts'
import type { GoogleTarget, Request } from './google-files.ts'
import type { Transfers } from './index.ts'

const text = z.string().min(1)
const id = text.regex(/^[a-zA-Z0-9_-]+$/)
const filesURL = 'https://www.googleapis.com/drive/v3/files/'
const createURL = 'https://www.googleapis.com/upload/drive/v3/files'
export const driveUpload = z.strictObject({
  folder: id.describe('Exact destination folder ID from drive_search.'),
  name: text.regex(/^[^\u0000-\u001f\u007f]+$/).describe('Literal name for the new file.'),
  source: z.strictObject({ file: text, version: z.int().positive() }),
})

const destination = z.object({
  id,
  name: text,
  mimeType: z.literal('application/vnd.google-apps.folder'),
  trashed: z.literal(false),
  capabilities: z.object({ canAddChildren: z.literal(true) }),
  driveId: id.optional(),
  parents: z.array(id).optional(),
  shared: z.boolean().optional(),
})
export async function driveFolder(folder: string, request: Request) {
  const url = new URL(filesURL + folder)
  url.searchParams.set('supportsAllDrives', 'true')
  url.searchParams.set(
    'fields',
    'id,name,mimeType,trashed,capabilities(canAddChildren),driveId,parents,shared',
  )
  const { data } = destination.safeParse(await (await request(url, {}, false)).json())
  if (!data || (folder !== 'root' && data.id !== folder))
    throw new ConnectorError('Select a Google Drive folder where this account can add files.', 403)
  return data
}

const uncertain = () =>
  new ConnectorError(
    'Drive did not confirm the new file and its contents. Check the destination before repeating the upload.',
    502,
    true,
  )
const created = z.object({
  id,
  name: text,
  version: text,
  parents: z.array(id),
  size: text,
  sha256Checksum: text.optional(),
})

export async function sendDrive(
  { name, source, folder: selected }: z.output<typeof driveUpload>,
  request: Request,
  files?: Transfers,
  target?: GoogleTarget,
) {
  if (!files || !target || !('folder' in target))
    throw new ConnectorError('Select a Library version and a Drive folder in a conversation.', 400)
  const { id: folder } = target.folder
  const { bytes, mime } = await files.load(source)
  const hash = createHash('sha256').update(bytes).digest('hex')
  // Resumable files.create works for small and large blobs. The session
  // creates no file until the PUT. Never update, change sharing or replay.
  const url = new URL(createURL)
  url.searchParams.set('uploadType', 'resumable')
  url.searchParams.set('supportsAllDrives', 'true')
  url.searchParams.set('fields', 'id,name,parents,size,version,sha256Checksum')
  const session = await request(
    url,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-upload-content-type': mime,
        'x-upload-content-length': String(bytes.length),
      },
      body: JSON.stringify({ name, parents: [folder] }),
    },
    false,
  )
  await session.body?.cancel()
  const location = session.headers.get('location')
  const upload = location && URL.parse(location)
  if (
    session.status !== 200 ||
    !upload ||
    upload.origin + upload.pathname !== createURL ||
    upload.searchParams.get('uploadType') !== 'resumable' ||
    upload.searchParams.getAll('uploadType').length !== 1 ||
    !upload.searchParams.get('upload_id') ||
    upload.searchParams.getAll('upload_id').length !== 1 ||
    upload.username ||
    upload.password ||
    upload.hash
  )
    throw new ConnectorError(
      'Drive did not open the requested upload session. No file data was sent.',
    )
  // The session may have taken time to open. Check the reviewed folder
  // again before the one request that transfers bytes and creates the file.
  if (!isDeepStrictEqual(await driveFolder(selected, request), target.folder))
    throw new ConnectorError('The Drive folder changed. Review the destination again.', 409)
  const response = await request(upload, {
    method: 'PUT',
    headers: { 'content-type': mime, 'content-length': String(bytes.length) },
    body: new Uint8Array(bytes),
  })
  if (response.status !== 200 && response.status !== 201) {
    await response.body?.cancel()
    throw uncertain()
  }
  const { data: saved } = created.safeParse(await response.json())
  if (
    !saved ||
    saved.name !== name ||
    saved.parents.length !== 1 ||
    saved.parents[0] !== folder ||
    saved.size !== String(bytes.length) ||
    (saved.sha256Checksum && saved.sha256Checksum.toLowerCase() !== hash)
  )
    throw uncertain()
  if (!saved.sha256Checksum) {
    // Drive may omit sha256Checksum. Verify this exact version from the
    // provider, without creating a second Library copy.
    const path = filesURL + saved.id
    try {
      const media = await request(new URL(path + '?alt=media&supportsAllDrives=true'), {}, false)
      if (media.status !== 200 || !Buffer.from(await media.arrayBuffer()).equals(bytes))
        throw uncertain()
      const check = await (
        await request(new URL(path + '?supportsAllDrives=true&fields=id,version'), {}, false)
      ).json()
      if (check?.id !== saved.id || check.version !== saved.version) throw uncertain()
    } catch {
      throw uncertain()
    }
  }
  return {
    saved: true,
    folder,
    id: saved.id,
    name,
    version: saved.version,
    source,
    bytes: bytes.length,
    sha256: hash,
  }
}
