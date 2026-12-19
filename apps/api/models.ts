import type { AuthEvent, AuthPrompt } from '@earendil-works/pi-ai'
import { type Hono } from 'hono'
import { z } from 'zod'
import type { ProviderAccess } from '../../packages/agent/loop.ts'
import { localInput } from '../../packages/models/local.ts'
import { id, Problem, requireValue, type DB } from '../../packages/db/index.ts'
export type App = Hono<{ Variables: { device: string; token: string } }>
type Login = {
  device: string
  controller: AbortController
  events: AuthEvent[]
  prompt?: AuthPrompt
  answer?: (response: string) => void
  state: 'active' | 'ready' | 'failed'
}
export function modelRoutes(app: App, access: ProviderAccess, db: DB) {
  const logins = new Map<string, Login>()
  const reviewLocal = 'Reload Rinkie and confirm the local server in Models.'
  function owned(key: string, device: string) {
    const l = requireValue(logins.get(key))
    if (l.device !== device) throw new Problem('This sign-in belongs to another device.', 403)
    return l
  }
  app.get('/api/models', async (c) => c.json(await access.catalog()))
  app.post('/api/models/local', async (c) => {
    await access.saveLocal(localInput.parse(await c.req.json()))
    await db.tx(async (tx) => tx.emit('models.changed'))
    return c.json({ ok: true })
  })
  app.post('/api/models/:provider/key', async (c) => {
    if (c.req.param('provider') === 'local') throw new Problem(reviewLocal, 409)
    const { key } = z.object({ key: z.string().min(1) }).parse(await c.req.json())
    try {
      await access.setKey(c.req.param('provider'), key)
    } catch {
      throw new Problem('Check your key and the selected provider.')
    }
    return c.json({ ok: true })
  })
  app.delete('/api/models/:provider', async (c) => {
    if (c.req.param('provider') === 'local') {
      const body = await c.req.text()
      if (!body) throw new Problem(reviewLocal, 409)
      const { revision } = localInput.pick({ revision: true }).parse(JSON.parse(body))
      await access.disconnectLocal(revision)
      await db.tx(async (tx) => tx.emit('models.changed'))
    } else await access.disconnect(c.req.param('provider'))
    return c.json({ ok: true })
  })
  app.post('/api/models/:provider/login', (c) => {
    const key = id(),
      device = c.get('device')
    const l: Login = { device, controller: new AbortController(), state: 'active', events: [] }
    logins.set(key, l)
    void access
      .login(c.req.param('provider'), {
        signal: l.controller.signal,
        notify(event) {
          l.events.push(event)
        },
        async prompt(info) {
          l.prompt = info
          return new Promise<string>((resolve, reject) => {
            const cancel = () => {
              reject(new Error('Cancelled'))
              l.prompt = undefined
              l.answer = undefined
            }
            l.controller.signal.addEventListener('abort', cancel, { once: true })
            info.signal?.addEventListener('abort', cancel, { once: true })
            l.answer = (v) => {
              l.controller.signal.removeEventListener('abort', cancel)
              info.signal?.removeEventListener('abort', cancel)
              l.answer = undefined
              l.prompt = undefined
              resolve(v)
            }
          })
        },
      })
      .then(
        () => {
          l.state = 'ready'
        },
        () => {
          l.state = 'failed'
        },
      )
    return c.json({ id: key })
  })
  app.get('/api/login/:id', (c) => {
    const l = owned(c.req.param('id'), c.get('device'))
    return c.json({
      state: l.state,
      events: l.events,
      prompt: l.prompt ? { ...l.prompt, signal: undefined } : undefined,
    })
  })
  app.post('/api/login/:id', async (c) => {
    const l = owned(c.req.param('id'), c.get('device'))
    const { answer } = z.object({ answer: z.string() }).parse(await c.req.json())
    requireValue(l.answer, 'No input requested', 409)(answer)
    return c.json({ ok: true })
  })
  app.delete('/api/login/:id', (c) => {
    const key = c.req.param('id'),
      l = owned(key, c.get('device'))
    l.controller.abort()
    logins.delete(key)
    return c.json({ ok: true })
  })
}
