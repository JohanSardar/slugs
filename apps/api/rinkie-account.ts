import type { App } from './models.ts'
import { setCookie } from 'hono/cookie'
import { z } from 'zod'
import type { DB } from '../../packages/db/index.ts'
import {
  accountDevice,
  claim,
  instanceAccount,
  instanceName,
  readClaim,
  release,
} from '../../packages/access/account.ts'

// The origin this request reached. The Host header was already checked against
// the Instance addresses, so a grant can only be redeemed for one of them.
export type AddressOf = (host?: string) => string

// Before device authentication: the public project settings and account sign-in.
export function accountSignIn(app: App, db: DB, addressOf: AddressOf) {
  app.get('/api/account/config', (c) => {
    const config = instanceAccount()
    return c.json(config ? { url: config.url, key: config.key } : {})
  })
  app.post('/api/account/session', async (c) => {
    const input = z
      .strictObject({
        grant: z.string().min(1).max(200),
        name: z.string().trim().min(1).max(80),
        pairing: z.string().trim().min(1).max(200).optional(),
      })
      .parse(await c.req.json())
    const { token, device } = await accountDevice(
      db,
      input,
      addressOf(c.req.header('host')),
      c.req.raw.signal,
    )
    setCookie(c, 'rinkie', token, {
      path: '/',
      httpOnly: true,
      sameSite: 'Strict',
      secure: addressOf(c.req.header('host')).startsWith('https:'),
    })
    return c.json({ device })
  })
}

export function accountRoutes(app: App, db: DB, addressOf: AddressOf) {
  app.get('/api/account', async (c) => {
    const found = await readClaim(db)
    return c.json({
      enabled: !!instanceAccount(),
      name: instanceName(),
      address: addressOf(c.req.header('host')),
      claim: found ?? null,
    })
  })
  app.post('/api/account/claim', async (c) => {
    const { grant } = z
      .strictObject({ grant: z.string().min(1).max(200) })
      .parse(await c.req.json())
    const found = await claim(db, grant, addressOf(c.req.header('host')), c.req.raw.signal)
    return c.json({ claim: found, name: instanceName() })
  })
  app.delete('/api/account', async (c) => {
    await release(db)
    return c.json({ ok: true })
  })
}
