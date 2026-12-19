import { createHash, timingSafeEqual } from 'node:crypto'
import type { Server } from 'node:http'
import { createAdaptorServer } from '@hono/node-server'
import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import {
  listContainedDir,
  PathAccessError,
  readContainedFile,
  resolveRootFolder,
  writeContainedFile,
} from './path.ts'
import { control, ControlRefused, controlRequest, type ControlPolicy } from './control.ts'

export type BridgeInput = {
  folder: string
  token: string
  port: number
  /** Optional identity check for a folder chosen in the desktop picker. */
  checkRoot?: (root: string) => Promise<boolean>
  /** Mac control, only on a desktop link. Absent means the route does not exist. */
  control?: Omit<ControlPolicy, 'cwd'>
}

export type RunningBridge = {
  url: string
  close: () => Promise<void>
}

const TOKEN_PATTERN = /^[\x21-\x7e]+$/

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}

export function validateToken(token: string): void {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    throw new Error('Bridge token must be a non-empty printable ASCII string without whitespace')
  }
}

function validatePort(port: number): void {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Bridge port must be an integer between 0 and 65535')
  }
}

function queryPath(rawUrl: string): string | null {
  const values = new URL(rawUrl).searchParams.getAll('path')
  if (values.length > 1) {
    throw new PathAccessError(400, 'Duplicate path parameter')
  }
  return values[0] ?? null
}

/**
 * The bridge's request handler for one owner-selected folder, without a listener.
 * Folder capability (list, read, write) without symlink traversal. Mac control only
 * when the desktop supplies a policy that the owner gates on the Mac.
 */
export async function bridgeHandler(
  input: Omit<BridgeInput, 'port'>,
): Promise<(request: Request) => Promise<Response>> {
  validateToken(input.token)
  const rootReal = await resolveRootFolder(input.folder)
  const expectedHash = sha256(input.token)

  const app = new Hono()

  async function checkRoot() {
    if (input.checkRoot && !(await input.checkRoot(rootReal)))
      throw new PathAccessError(409, 'The selected folder moved or is unavailable')
  }

  app.use('*', async (c, next) => {
    c.header('cache-control', 'no-store')
    c.header('x-content-type-options', 'nosniff')

    const auth = c.req.header('authorization')
    if (!auth || !auth.startsWith('Bearer ')) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    const provided = auth.slice('Bearer '.length)
    if (!provided || !timingSafeEqual(sha256(provided), expectedHash)) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    await next()
  })

  app.get('/v1/list', async (c) => {
    const rawPath = queryPath(c.req.url) ?? ''
    await checkRoot()
    const entries = await listContainedDir(rootReal, rawPath)
    return c.json({ entries }, 200)
  })

  app.get('/v1/file', async (c) => {
    const rawPath = queryPath(c.req.url)
    if (rawPath === null) {
      return c.json({ error: 'Missing path parameter' }, 400)
    }
    await checkRoot()
    const bytes = await readContainedFile(rootReal, rawPath)
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'content-type': 'application/octet-stream',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    })
  })

  app.put('/v1/file', async (c) => {
    const rawPath = queryPath(c.req.url)
    if (rawPath === null) {
      return c.json({ error: 'Missing path parameter' }, 400)
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    await checkRoot()
    await writeContainedFile(rootReal, rawPath, bytes)
    return c.body(null, 204)
  })

  const policy = input.control
  if (policy)
    app.post('/v1/control', async (c) => {
      const body = controlRequest.safeParse(await c.req.json().catch(() => undefined))
      if (!body.success) return c.json({ error: 'Unknown control request' }, 400)
      await checkRoot()
      return c.json(await control({ ...policy, cwd: rootReal }, body.data, c.req.raw.signal), 200)
    })

  app.notFound((c) => c.json({ error: 'Not found' }, 404))

  app.onError((error, c) => {
    c.header('cache-control', 'no-store')
    c.header('x-content-type-options', 'nosniff')
    if (error instanceof ControlRefused)
      return c.json({ error: error.message }, error.status as ContentfulStatusCode)
    if (error instanceof PathAccessError) {
      return c.json({ error: error.message }, error.status as ContentfulStatusCode)
    }
    return c.json({ error: 'Internal error' }, 500)
  })
  return async (request) => app.fetch(request)
}

/** Start a loopback-only HTTP bridge exposing a single owner-selected folder. */
export async function startBridge(input: BridgeInput): Promise<RunningBridge> {
  validatePort(input.port)
  const fetch = await bridgeHandler(input)
  const server = createAdaptorServer({ fetch }) as Server

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      reject(error)
    }
    server.once('error', onError)
    server.listen(input.port, '127.0.0.1', () => {
      server.off('error', onError)
      resolve()
    })
  })

  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('Bridge failed to determine bound loopback port')
  }

  let closing: Promise<void> | null = null
  const close = (): Promise<void> => {
    if (closing) return closing
    closing = new Promise<void>((resolve, reject) => {
      server.closeAllConnections?.()
      server.close((error) => {
        if (error) reject(error)
        else resolve()
      })
    })
    return closing
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    close,
  }
}
