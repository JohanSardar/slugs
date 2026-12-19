import { createHash } from 'node:crypto'
import { z } from 'zod'
import { ConnectorError } from './http.ts'
import type { Transfers } from './index.ts'
import { attachmentType, rawMail } from './mime.ts'
import { replyTo, type Reply } from './gmail-reply.ts'
import { driveFolder, driveUpload } from './drive-upload.ts'

export type Request = (url: URL, init?: RequestInit, action?: boolean) => Promise<Response>
export type GoogleTarget = { reply: Reply } | { folder: Awaited<ReturnType<typeof driveFolder>> }
export function post(payload: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  }
}
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
export const gmail = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
const text = z.string().min(1)
const id = text.regex(/^[a-zA-Z0-9_-]+$/)
const name = text.regex(/^[^\u0000-\u001f\u007f]+$/)
export const download = z.strictObject({
  id,
  version: text
    .optional()
    .describe('Exact current Drive version string from drive_search, if required.'),
  export: z.strictObject({ mimeType: text, name }).optional(),
})
export const attachment = z.strictObject({
  messageId: id,
  partId: z.string().optional().describe('Exact MIME part ID. The root part can have an empty ID.'),
  name: name
    .optional()
    .describe('Output name if needed, for example when the part has no filename.'),
})
export const mail = z
  .strictObject({
    to: z.email(),
    replyToMessageId: id
      .optional()
      .describe(
        'Gmail message ID from this account. Reply in its conversation to the explicit to address.',
      ),
    subject: z
      .string()
      .regex(/^[^\r\n]*$/)
      .optional()
      .describe(
        'Required for new mail. Omit for replies to keep the original subject, or supply its exact value.',
      ),
    body: text,
    attachments: z
      .array(z.strictObject({ file: text, version: z.int().positive() }))
      .optional()
      .describe(
        'Copy file IDs and versions from the Library. Do not supply names, paths, URLs or bytes.',
      ),
  })
  .refine((v) => v.replyToMessageId !== undefined || !!v.subject)

export async function googleTarget(
  tool: string,
  args: Record<string, unknown>,
  request: Request,
): Promise<GoogleTarget | undefined> {
  if (tool === 'drive_upload') {
    const input = driveUpload.safeParse(args)
    if (!input.success)
      throw new ConnectorError(
        'Choose a Drive folder ID, a new name and an exact Library source.',
        400,
      )
    return { folder: await driveFolder(input.data.folder, request) }
  }
  if (tool === 'gmail_send' && args.replyToMessageId !== undefined) {
    const input = mail.safeParse(args)
    if (!input.success)
      throw new ConnectorError('Check the Gmail message ID, recipient, subject and body.', 400)
    const { replyToMessageId: messageId, subject } = input.data
    const url = new URL(gmail + '/' + messageId)
    url.searchParams.set('format', 'metadata')
    url.searchParams.set('fields', 'id,threadId,payload(headers)')
    for (const name of ['Message-ID', 'Subject', 'References', 'In-Reply-To'])
      url.searchParams.append('metadataHeaders', name)
    const data = await (await request(url, {}, false)).json()
    return { reply: replyTo(data, messageId!, subject) }
  }
}

function library(files?: Transfers) {
  if (!files)
    throw new ConnectorError(
      'Ask a Rink with access to this account in the conversation where you want to use the Library.',
      400,
    )
  return files
}

export async function receiveDrive(
  args: z.output<typeof download>,
  request: Request,
  files?: Transfers,
) {
  const target = library(files)
  const url = 'https://www.googleapis.com/drive/v3/files/' + args.id
  const metadata = new URL(url)
  metadata.searchParams.set('supportsAllDrives', 'true')
  metadata.searchParams.set(
    'fields',
    'id,name,mimeType,version,size,sha256Checksum,capabilities(canDownload),exportLinks',
  )
  const source = await (await request(metadata)).json()
  if (
    source?.id !== args.id ||
    typeof source.version !== 'string' ||
    !source.version ||
    !source.name ||
    !source.mimeType
  )
    throw new ConnectorError('Drive did not return the requested file metadata.')
  if (args.version !== undefined && source.version !== args.version)
    throw new ConnectorError(
      'The Drive version changed. Check drive_search for the current file.',
      409,
    )
  if (source.capabilities?.canDownload === false)
    throw new ConnectorError('Drive does not allow downloading this file with this account.', 403)
  if (!args.export && source.exportLinks && Object.keys(source.exportLinks).length)
    throw new ConnectorError(
      'Choose an export MIME type and output name for this Google Workspace file.',
      400,
    )

  // Use only the fixed API origin. A provider link is never a download target.
  const content = new URL(url + (args.export ? '/export' : ''))
  if (args.export) content.searchParams.set('mimeType', args.export.mimeType)
  else content.search = 'alt=media&supportsAllDrives=true'
  const response = await request(content)
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new ConnectorError('Drive did not return a complete file.')
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!args.export && source.size != null && String(bytes.length) !== source.size)
    throw new ConnectorError('The downloaded size did not match the Drive file.')
  if (!args.export && source.sha256Checksum) {
    if (
      typeof source.sha256Checksum !== 'string' ||
      sha256(bytes) !== source.sha256Checksum.toLowerCase()
    )
      throw new ConnectorError('The download did not match the Drive checksum.')
  } else {
    // Exports and some blobs have no content checksum. A Drive version
    // increases on every change, including while the export was running.
    metadata.searchParams.set('fields', 'id,version')
    const after = await (await request(metadata)).json()
    if (after?.id !== args.id || after.version !== source.version)
      throw new ConnectorError(
        'Drive changed during download. Check the current file before retrying.',
        409,
      )
  }
  const name = args.export?.name ?? source.name
  const mime = args.export?.mimeType ?? source.mimeType
  target.receive({ name, mime, bytes })
  return {
    id: args.id,
    version: source.version,
    ...(args.export && { exportMimeType: args.export.mimeType }),
    name,
    mime,
    bytes: bytes.length,
  }
}

const body = z.object({
  size: z.int().nonnegative(),
  attachmentId: text.optional(),
  data: z.string().optional(),
})
const part = z.object({
  partId: z.string(),
  filename: z.string().optional(),
  mimeType: text,
  body,
  get parts(): z.ZodOptional<z.ZodArray<typeof part>> {
    return z.array(part).optional()
  },
})

export async function receiveAttachment(
  args: z.output<typeof attachment>,
  request: Request,
  files?: Transfers,
) {
  const target = args.partId === undefined ? undefined : library(files)
  const url = gmail + '/' + args.messageId
  const message = await (await request(new URL(url + '?format=full&fields=id,payload'))).json()
  const root = part.safeParse(message?.payload)
  if (message?.id !== args.messageId || !root.success)
    throw new ConnectorError('Gmail did not return the requested message parts.')
  const parts = [root.data]
  for (const item of parts) if (item.parts) parts.push(...item.parts)
  const available = parts.filter((p) => !p.parts?.length || p.body.attachmentId || p.body.data)
  if (!target)
    return available.map(({ partId, filename, mimeType, body }) => ({
      partId,
      ...(filename !== undefined && { filename }),
      mimeType,
      size: body.size,
    }))
  const matches = available.filter((p) => p.partId === args.partId)
  if (matches.length !== 1)
    throw new ConnectorError('Choose an exact partId. Omit partId to list the message parts.', 400)
  const item = matches[0]
  const name = args.name ?? item.filename
  if (!name) throw new ConnectorError('This part has no filename. Supply an output name.', 400)
  const remote = item.body.attachmentId
  // A part ID selects metadata locally. Only its server-issued attachment
  // ID may fill the single path segment in attachments.get.
  if (remote && (remote === '.' || remote === '..' || /[\\/?#%\u0000-\u001f\u007f]/.test(remote)))
    throw new ConnectorError('Gmail returned an invalid attachment ID.')
  const content = remote
    ? body.safeParse(
        await (await request(new URL(url + '/attachments/' + encodeURIComponent(remote)))).json(),
      ).data
    : item.body
  if (!content || content.size !== item.body.size || (content.size && !content.data))
    throw new ConnectorError('Gmail did not return the complete attachment.')
  const data = content.data ?? ''
  const bytes = Buffer.from(data, 'base64url')
  const encoded = bytes.toString('base64url')
  const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')
  if (bytes.length !== content.size || (data !== encoded && data !== padded))
    throw new ConnectorError('The Gmail attachment encoding or byte count was invalid.')
  const mime = item.mimeType
  target.receive({ name, mime, bytes })
  return { messageId: args.messageId, partId: item.partId, name, mime, bytes: bytes.length }
}

export async function sendMail(
  args: z.output<typeof mail>,
  request: Request,
  files?: Transfers,
  target?: GoogleTarget,
) {
  const reply = target && 'reply' in target ? target.reply : undefined
  if (reply?.messageId !== args.replyToMessageId)
    throw new ConnectorError('Check the Gmail message before replying.', 409)
  const refs = args.attachments ?? []
  const loaded = []
  for (const ref of refs) {
    const { name, mime, bytes } = await library(files).load(ref)
    loaded.push({ name, bytes, ...attachmentType(mime) })
  }
  const subject = reply ? reply.subject : args.subject!
  const raw = rawMail({ ...args, subject }, loaded, reply)
  const response = await request(new URL(gmail + '/send'), post({ raw, threadId: reply?.threadId }))
  const result = await response.json()
  if (typeof result?.id !== 'string' || !result.id)
    throw new ConnectorError(
      'Gmail did not confirm a message ID. Check Sent before repeating this action.',
      502,
      true,
    )
  if (
    reply &&
    ((response.status !== 200 && response.status !== 201) || result.threadId !== reply.threadId)
  )
    throw new ConnectorError(
      'Gmail did not confirm the requested conversation. Check Sent before replying again.',
      502,
      true,
    )
  if (!loaded.length && !reply) return result
  return {
    id: result.id,
    ...(result.threadId && { threadId: result.threadId }),
    to: args.to,
    ...(reply && { subject, replyToMessageId: reply.messageId }),
    attachments: loaded.map(({ bytes, ...file }, i) => ({
      ...refs[i],
      ...file,
      bytes: bytes.length,
      hash: sha256(bytes),
    })),
  }
}
