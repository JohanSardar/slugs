import { z } from 'zod'
import type { App } from './models.ts'
import type { DB } from '../../packages/db/index.ts'
import {
  saveFile,
  searchContents,
  copyVersion,
  readFileVersion,
  restoreVersion,
  updateFile,
  downloadHeaders,
} from '../../packages/library/index.ts'
import { ref } from '../../packages/tools/cards.ts'
import { deleteFile, finishDeletions } from '../../packages/library/delete.ts'
export async function libraryRoutes(app: App, db: DB) {
  await finishDeletions(db)
  app.post('/api/files', async (c) => {
    const fields = c.req.query()
    const query = z
      .object({
        rink: z.string(),
        chat: z.string(),
        name: fields.upload && fields.file ? z.string().optional() : z.string(),
        upload: z.uuid().toLowerCase().optional(),
        folder: z.string().optional(),
        file: z.string().optional(),
        version: z.coerce.number().int().positive().optional(),
      })
      .parse(fields)
    const editing = query.upload
      ? query.file !== undefined || query.version !== undefined
      : query.file
    const base = editing ? ref.parse(query) : undefined
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const saved = await db.tx((tx) =>
      saveFile(tx, {
        ...query,
        name: query.name ?? null,
        folder: query.upload ? query.folder : undefined,
        mime: c.req.header('Content-Type') || 'application/octet-stream',
        bytes,
        base,
      }),
    )
    return c.json(saved)
  })
  app.post('/api/files/search', async (c) => {
    const { query } = z.object({ query: z.string() }).parse(await c.req.json())
    return c.json(await searchContents(db, query, c.req.raw.signal))
  })
  app.post('/api/files/:file/copy', async (c) => {
    const { version, ...target } = z
      .object({
        version: z.number().int().positive(),
        chat: z.string(),
        rink: z.string(),
        members: z.array(z.string()),
      })
      .strict()
      .parse(await c.req.json())
    const source = { file: c.req.param('file'), version }
    return c.json(await db.tx((tx) => copyVersion(tx, source, target)))
  })
  app.get('/api/files/:file/:version', async (c) => {
    const version = ref.parse({
      file: c.req.param('file'),
      version: Number(c.req.param('version')),
    })
    const data = await db.tx((tx) => readFileVersion(tx, version, undefined, true))
    const headers = new Headers(downloadHeaders(data))
    headers.set('Accept-Ranges', 'bytes')
    const bytes = new Uint8Array(data.bytes)
    // Audio and video seek with one range. Anything else gets the whole file.
    const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '') ?? []
    if (!from && !to) return new Response(bytes, { headers })
    const start = from ? Number(from) : Math.max(0, bytes.length - Number(to))
    const end = from && to ? Math.min(Number(to), bytes.length - 1) : bytes.length - 1
    if (from && to && Number(to) < start) return new Response(bytes, { headers })
    if (start >= bytes.length) {
      headers.set('Content-Range', `bytes */${bytes.length}`)
      return new Response(null, { status: 416, headers })
    }
    headers.set('Content-Range', `bytes ${start}-${end}/${bytes.length}`)
    return new Response(bytes.subarray(start, end + 1), { status: 206, headers })
  })
  app.delete('/api/files/:file', async (c) => {
    const { version, name } = z
      .strictObject({ version: z.int().positive(), name: z.string().min(1) })
      .parse(await c.req.json())
    await deleteFile(db, { file: c.req.param('file'), version, name })
    return c.json({ ok: true })
  })
  app.patch('/api/files/:file', async (c) => {
    const changes = z
      .object({
        name: z.string().optional(),
        folder: z.string().optional(),
        pinned: z.boolean().optional(),
      })
      .strict()
      .parse(await c.req.json())
    await db.tx((tx) => updateFile(tx, c.req.param('file'), changes))
    return c.json({ ok: true })
  })
  app.post('/api/files/:file/restore', async (c) => {
    const key = c.req.param('file')
    const { version, base } = z
      .object({ version: z.number().int().positive(), base: z.number().int().positive() })
      .parse(await c.req.json())
    return c.json(
      await db.tx((tx) => restoreVersion(tx, { file: key, version }, { file: key, version: base })),
    )
  })
}
