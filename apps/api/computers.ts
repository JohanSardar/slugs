import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dockerEnv, dockerHost, saveDockerHost } from '../../packages/computers/docker.ts'
import { z } from 'zod'
import { streamSSE } from 'hono/streaming'
import { MAX_CLIPBOARD_BYTES } from 'screen-relay/protocol'
import { harnesses } from '../../packages/contracts/harnesses.ts'
import type { App } from './models.ts'
import { type DB, Problem } from '../../packages/db/index.ts'
import {
  provision,
  operate,
  operation,
  lifecycle,
  openPreview,
  clipboard,
} from '../../packages/computers/service.ts'

const provider = z.enum(['e2b', 'daytona', 'docker'])

const run = promisify(execFile)

function sshHost(value: string) {
  if (!/^ssh:\/\/(?:[\w.+-]+@)?(?:[\w][\w.-]*|\[[\da-f:]+\])(?::\d+)?\/?$/i.test(value))
    return false
  return URL.canParse(value)
}

async function dockerSetup(signal: AbortSignal) {
  const target = dockerHost()
  // An externally configured endpoint may contain credentials.
  const host = target && sshHost(target) ? target : null
  const name = host ? host.slice(6) : target ? 'the configured host' : 'this Mac'
  try {
    const { stdout } = await run('docker', ['version', '--format', '{{.Server.Version}}'], {
      env: dockerEnv(target),
      signal,
    })
    const serverVersion = stdout.trim()
    if (serverVersion)
      return {
        ready: true,
        host,
        serverVersion,
        note: `Connected to ${name} (Docker ${serverVersion})`,
      }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return { ready: false, host, note: 'Docker isn’t installed on this Mac.' }
  }
  return { ready: false, host, note: `Couldn’t reach Docker on ${name}.` }
}

const screenControl = z.object({ controlRevision: z.uuid().optional() })
const settings = z.object({
  name: z.string().trim().min(1),
  mode: z.enum(['manual', 'auto', 'always']).optional(),
  members: z.array(z.string()).optional(),
  idleSeconds: z.number().positive().nullish(),
})
const changes = settings.extend({
  settingsVersion: z.number().int().optional(),
  harnesses: z.array(z.object({ rink: z.string(), cli: z.enum(harnesses) })).optional(),
})
export function computerRoutes(app: App, db: DB) {
  app.patch('/api/computers/setup/docker', async (c) => {
    const { host } = z.object({ host: z.string().trim().nullable() }).parse(await c.req.json())
    if (host && !sshHost(host))
      throw new Problem('Enter an SSH address such as ssh://hostinger-vps.', 400)
    try {
      saveDockerHost(host || null)
    } catch {
      throw new Problem('Couldn’t save the Docker host. Check access to Rinkie settings.', 503)
    }
    return c.json(await dockerSetup(c.req.raw.signal))
  })
  app.get('/api/computers/setup/:provider', async (c) => {
    const location = provider.parse(c.req.param('provider'))
    if (location === 'docker') return c.json(await dockerSetup(c.req.raw.signal))
    if (location === 'e2b')
      return c.json({
        note: process.env.E2B_API_KEY
          ? 'This Instance has an E2B API key.'
          : 'Add an E2B API key to this Instance.',
      })
    const { DAYTONA_API_KEY, DAYTONA_JWT_TOKEN, DAYTONA_ORGANIZATION_ID } = process.env
    return c.json({
      note:
        DAYTONA_API_KEY || (DAYTONA_JWT_TOKEN && DAYTONA_ORGANIZATION_ID)
          ? 'This Instance has Daytona credentials.'
          : 'Add a Daytona API key or a JWT and organization ID to this Instance.',
    })
  })
  app.post('/api/computers', async (c) => {
    const v = settings
      .extend({
        owner: z.string(),
        location: provider,
        id: z.string().optional(),
        request: z.uuid().optional(),
      })
      .parse(await c.req.json())
    return c.json({ id: await provision(db, v) })
  })
  app.patch('/api/computers/:id', async (c) => {
    const {
      name,
      mode,
      idleSeconds,
      members,
      harnesses: grants,
      settingsVersion,
    } = changes.parse(await c.req.json())
    const computer = c.req.param('id')
    await db.tx(async (tx) => {
      const current = await tx.one(
        'select owner,members,settings_version,location,idle_seconds from computers where id=$1 for update',
        [computer],
      )
      if (settingsVersion !== undefined && current.settings_version !== settingsVersion)
        throw new Problem(
          'Settings changed. Reopen Computer settings to review them before saving.',
          409,
        )
      if (grants && settingsVersion === undefined)
        throw new Problem(
          'Review the current Computer settings before changing coding assistants.',
          409,
        )
      if (
        !(await tx.first('select id from devices where id=$1 and revoked is null for share', [
          c.get('device'),
        ]))
      )
        throw new Problem('This device is no longer connected.', 401)
      if (
        members &&
        (await tx.all('select id from rinks where id=any($1)', [members])).length !== members.length
      )
        throw new Problem('Choose existing Rinks.')
      const access = [current.owner, ...(members ?? current.members)]
      if (grants?.some((g) => !access.includes(g.rink)))
        throw new Problem('A Rink needs access to this Computer to use its coding assistants.', 403)
      if (grants?.length && current.location === 'unconfigured')
        throw new Problem('Set up this Computer first.', 409)
      await tx.all(
        `update computers set name=$2,mode=coalesce($3,mode),members=coalesce($4,members),
         idle_seconds=$5,settings_version=settings_version+1,updated=clock_timestamp() where id=$1`,
        [
          computer,
          name,
          mode,
          members,
          idleSeconds === undefined ? current.idle_seconds : idleSeconds,
        ],
      )
      // Preserve IDs on unchanged grants. Revocation followed by a new grant cannot revive an approval.
      const desired = grants && JSON.stringify(grants)
      await tx.all(
        `delete from harness_grants g where g.computer=$1 and
        (not g.rink=any($2) or ($3::jsonb is not null and not exists
           (select 1 from jsonb_to_recordset($3) a(rink text,cli text) where (a.rink,a.cli)=(g.rink,g.cli))))`,
        [computer, access, desired],
      )
      if (grants?.length)
        await tx.all(
          `insert into harness_grants(id,computer,rink,cli)
          select gen_random_uuid()::text,$1,rink,cli from jsonb_to_recordset($2) a(rink text,cli text)
          on conflict(computer,rink,cli) do nothing`,
          [computer, desired],
        )
      tx.emit(
        'computer.updated',
        {},
        { computer, device: c.get('device'), members, mode, idleSeconds, harnesses: grants },
      )
    })
    return c.json({ ok: true })
  })
  app.post('/api/computers/:id', async (c) => {
    const { action, controlRevision } = screenControl
      .extend({ action: z.enum(['wake', 'sleep', 'destroy', 'take', 'release']) })
      .parse(await c.req.json())
    await lifecycle(db, c.req.param('id'), action, c.get('device'), controlRevision)
    return c.json({ ok: true })
  })
  // All the desktops a viewer selected share one connection, even on HTTP/1.
  app.get('/api/screens', (c) => {
    const ids = new Set(z.array(z.string().min(1)).nonempty().parse(c.req.queries('id')))
    const device = c.get('device')
    const video = c.req.query('video') === 'h264'
    c.header('X-Accel-Buffering', 'no')
    const response = streamSSE(c, async (stream) => {
      const controller = new AbortController()
      stream.onAbort(() => controller.abort())
      const signal = AbortSignal.any([controller.signal, c.req.raw.signal])
      await Promise.all(
        [...ids].map(async (id) => {
          try {
            const { read, watch } = await openPreview(db, id, device, signal)
            if (video) {
              await watch(async (packet) => {
                const frame = Buffer.from(
                  packet.buffer,
                  packet.byteOffset,
                  packet.byteLength,
                ).toString('base64')
                await stream.writeSSE({ data: JSON.stringify({ id, frame }) })
              })
              return
            }
            let previous: string | undefined
            while (!signal.aborted) {
              const base64 = await read()
              if (signal.aborted) return
              // A stationary desktop needs only a heartbeat, not another copy of the same pixels.
              if (base64 === previous) await stream.write(': unchanged\n\n')
              else await stream.writeSSE({ data: JSON.stringify({ id, base64 }) })
              previous = base64
            }
          } catch (cause) {
            if (signal.aborted) return
            const error = cause instanceof Problem ? cause.message : 'The live preview stopped.'
            await stream.writeSSE({ data: JSON.stringify({ id, error }) })
          }
        }),
      )
    })
    response.headers.set('Cache-Control', 'no-store')
    return response
  })
  app.get('/api/computers/:id/screen', async (c) => {
    const { read } = await openPreview(db, c.req.param('id'), c.get('device'), c.req.raw.signal)
    return c.json({ base64: await read() })
  })
  app.post('/api/computers/:id/clipboard', async (c) => {
    const { controlRevision, text } = z
      .object({ controlRevision: z.uuid(), text: z.string().optional() })
      .strict()
      .parse(await c.req.json())
    if (text !== undefined) {
      if (!text.isWellFormed() || text.includes('\0'))
        throw new Problem('Screen Relay needs UTF-8 text without null characters.')
      if (Buffer.byteLength(text) > MAX_CLIPBOARD_BYTES)
        throw new Problem(
          `Screen Relay accepts up to ${MAX_CLIPBOARD_BYTES / 1024} KiB of clipboard text. Transfer a file for longer text.`,
          413,
        )
    }
    c.header('Cache-Control', 'no-store')
    return c.json(
      await clipboard(
        db,
        c.req.param('id'),
        { device: c.get('device'), controlRevision },
        text,
        c.req.raw.signal,
      ),
    )
  })
  app.post('/api/computers/:id/operate', async (c) => {
    const body = await c.req.json()
    const op = operation.parse(body)
    const { controlRevision } = screenControl.parse(body)
    const key = c.req.param('id')
    const device = c.get('device')
    const result = await operate(db, key, { device, controlRevision }, op, c.req.raw.signal)
    if (op.op !== 'screen')
      await db.tx(async (tx) =>
        tx.emit('computer.action', {}, { computer: key, op: op.op, device }),
      )
    return c.json(result as Record<string, unknown>)
  })
}
