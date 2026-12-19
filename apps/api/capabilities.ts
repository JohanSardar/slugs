// Owner settings for Rink capabilities, and the signed webhooks providers call.
// Owner routes sit behind device sign-in and the Instance-owner guard. Webhooks
// carry no session, so each one checks its provider's signature first.
import { z } from 'zod'
import { Problem, type DB } from '../../packages/db/index.ts'
import { capabilities } from '../../packages/machines/control.ts'
import { grantControl } from '../../packages/tools/mac.ts'
import {
  deleteItem,
  grantItem,
  item,
  listItems,
  onePasswordFields,
  onePasswordItems,
  saveItem,
} from '../../packages/tools/vault.ts'
import {
  deleteRecording,
  frame,
  playback,
  recordings,
  recordingSettings,
} from '../../packages/computers/recording.ts'
import {
  addAddress,
  approveSender,
  blockSender,
  readThread,
  receive,
  threads,
} from '../../packages/tools/channels.ts'
import { parseWhatsApp, verifySubscription, verifyWhatsApp } from '../../packages/tools/whatsapp.ts'
import { recallEvent, verifyRecall } from '../../packages/tools/meetings.ts'
import { ownerHangup, takeover, twilioEvent, verifyTwilio } from '../../packages/tools/calls.ts'
import { addMerchant, listOrders, merchantHook } from '../../packages/tools/orders.ts'
import { hubSignature, setting } from '../../packages/tools/hooks.ts'
import type { App } from './models.ts'

const raw = async (c: { req: { arrayBuffer(): Promise<ArrayBuffer> } }) =>
  Buffer.from(await c.req.arrayBuffer())
const refuse = () => new Problem('Signature check failed.', 401)
const channel = z.enum(['email', 'whatsapp'])

/** Mount before device sign-in. */
export function capabilityHooks(app: App, db: DB) {
  // A signed JSON relay for inbound mail, such as an Email Worker or a provider's route.
  app.post('/hooks/email', async (c) => {
    const body = await raw(c)
    const secret = setting('RINKIE_EMAIL_WEBHOOK_SECRET', 'accept inbound email')
    if (!hubSignature(secret, body, c.req.header('x-rinkie-signature'))) throw refuse()
    const m = z
      .object({
        from: z.string(),
        to: z.array(z.string()).min(1),
        subject: z.string().optional(),
        text: z.string(),
        messageId: z.string().min(1),
        inReplyTo: z.string().optional(),
        references: z.array(z.string()).optional(),
      })
      .parse(JSON.parse(body.toString('utf8')))
    const results = []
    for (const to of m.to)
      results.push(
        await receive(db, {
          channel: 'email',
          to,
          from: m.from,
          subject: m.subject,
          body: m.text,
          external: m.messageId,
          inReplyTo: m.inReplyTo,
          references: m.references,
        }),
      )
    return c.json({ results })
  })
  app.get('/hooks/whatsapp', (c) => {
    const challenge = verifySubscription(c.req.query())
    if (challenge === null) throw new Problem('Verification failed.', 403)
    return c.text(challenge)
  })
  app.post('/hooks/whatsapp', async (c) => {
    const body = await raw(c)
    if (!verifyWhatsApp(body, c.req.header('x-hub-signature-256'))) throw refuse()
    const results = []
    for (const m of parseWhatsApp(JSON.parse(body.toString('utf8'))))
      results.push(
        await receive(db, {
          channel: 'whatsapp',
          to: m.display,
          from: m.from,
          name: m.name,
          body: m.body,
          external: m.id,
        }),
      )
    return c.json({ results })
  })
  app.post('/hooks/recall', async (c) => {
    const body = await raw(c)
    if (!verifyRecall(body, (name) => c.req.header(name))) throw refuse()
    return c.json(await recallEvent(db, JSON.parse(body.toString('utf8'))))
  })
  app.post('/hooks/twilio/:call/:kind', async (c) => {
    const body = await raw(c)
    const params = Object.fromEntries(new URLSearchParams(body.toString('utf8')))
    const origin = setting('RINKIE_ORIGIN', 'verify Twilio callbacks')
    const url = new URL(new URL(c.req.url).pathname + new URL(c.req.url).search, origin).href
    if (!verifyTwilio(url, params, c.req.header('x-twilio-signature'))) throw refuse()
    const kind = c.req.param('kind')
    if (!['status', 'recording', 'transcript'].includes(kind))
      throw new Problem('Unknown callback.', 404)
    return c.json(await twilioEvent(db, c.req.param('call'), kind, params))
  })
  app.post('/hooks/merchants/:id', async (c) => {
    const result = await merchantHook(
      db,
      c.req.param('id'),
      await raw(c),
      c.req.header('merchant-signature'),
    )
    if (!result) throw refuse()
    return c.json({ received: true, ...result })
  })
}

/** Mount after device sign-in. The member guard keeps these to the Instance owner. */
export function capabilityRoutes(app: App, db: DB) {
  app.put('/api/capabilities/mac/:machine/:rink', async (c) => {
    const { control } = z
      .object({ control: z.array(z.enum(capabilities)) })
      .parse(await c.req.json())
    return c.json({
      control: await grantControl(db, c.req.param('machine'), c.req.param('rink'), control),
    })
  })

  app.get('/api/capabilities/vault', async (c) => c.json(await listItems(db)))
  app.post('/api/capabilities/vault', async (c) =>
    c.json(await saveItem(db, item.parse(await c.req.json()))),
  )
  app.put('/api/capabilities/vault/:id', async (c) => {
    if (!(await db.first('select from vault_items where id=$1', [c.req.param('id')])))
      throw new Problem('Vault item not found.', 404)
    return c.json(await saveItem(db, item.parse(await c.req.json()), c.req.param('id')))
  })
  app.put('/api/capabilities/vault/:id/grants', async (c) => {
    const { grants } = z.object({ grants: z.array(z.string()) }).parse(await c.req.json())
    return c.json(await grantItem(db, c.req.param('id'), grants))
  })
  app.delete('/api/capabilities/vault/:id', async (c) => {
    await deleteItem(db, c.req.param('id'))
    return c.json({ ok: true })
  })
  app.get('/api/capabilities/1password/items', async (c) =>
    c.json(await onePasswordItems(c.req.query('vault'))),
  )
  app.get('/api/capabilities/1password/items/:id', async (c) =>
    c.json(await onePasswordFields(c.req.param('id'))),
  )

  app.put('/api/capabilities/computers/:id/recording', async (c) => {
    const v = z
      .object({ enabled: z.boolean(), days: z.int().positive().nullable() })
      .parse(await c.req.json())
    return c.json(await recordingSettings(db, c.req.param('id'), v))
  })
  app.get('/api/capabilities/computers/:id/recordings', async (c) =>
    c.json(await recordings(db, c.req.param('id'))),
  )
  app.get('/api/capabilities/computers/:id/recordings/:rec', async (c) =>
    c.json(await playback(db, c.req.param('id'), c.req.param('rec'))),
  )
  app.get('/api/capabilities/computers/:id/recordings/:rec/frames/:seq', async (c) => {
    const png = await frame(db, c.req.param('id'), c.req.param('rec'), Number(c.req.param('seq')))
    return c.body(new Uint8Array(png), 200, { 'content-type': 'image/png' })
  })
  app.delete('/api/capabilities/computers/:id/recordings/:rec', async (c) => {
    await deleteRecording(db, c.req.param('id'), c.req.param('rec'))
    return c.json({ ok: true })
  })

  app.post('/api/capabilities/addresses', async (c) =>
    c.json(await addAddress(db, await c.req.json())),
  )
  app.delete('/api/capabilities/addresses/:id', async (c) => {
    await db.all('delete from rink_addresses where id=$1', [c.req.param('id')])
    return c.json({ ok: true })
  })
  app.get('/api/capabilities/rinks/:rink/threads', async (c) =>
    c.json(await threads(db, c.req.param('rink'))),
  )
  app.get('/api/capabilities/rinks/:rink/threads/:id', async (c) =>
    c.json(await readThread(db, c.req.param('rink'), c.req.param('id'), true)),
  )
  const contact = z.object({ rink: z.string(), channel, address: z.string().min(1) })
  app.post('/api/capabilities/contacts/approve', async (c) => {
    const v = contact.parse(await c.req.json())
    return c.json(await approveSender(db, v.rink, v.channel, v.address))
  })
  app.post('/api/capabilities/contacts/block', async (c) => {
    const v = contact.parse(await c.req.json())
    await blockSender(db, v.rink, v.channel, v.address)
    return c.json({ ok: true })
  })

  app.post('/api/capabilities/calls/:id/takeover', async (c) => {
    const { number } = z.object({ number: z.string().min(1) }).parse(await c.req.json())
    return c.json(await takeover(db, c.req.param('id'), number, c.req.raw.signal))
  })
  app.post('/api/capabilities/calls/:id/hangup', async (c) =>
    c.json(await ownerHangup(db, c.req.param('id'))),
  )
  app.get('/api/capabilities/calls/:id', async (c) => {
    const row = await db.first('select * from calls where id=$1', [c.req.param('id')])
    if (!row) throw new Problem('Call not found.', 404)
    return c.json(row)
  })
  app.get('/api/capabilities/meetings/:id', async (c) => {
    const row = await db.first('select * from meetings where id=$1', [c.req.param('id')])
    if (!row) throw new Problem('Meeting not found.', 404)
    return c.json(row)
  })

  app.post('/api/capabilities/merchants', async (c) =>
    c.json(await addMerchant(db, await c.req.json())),
  )
  app.get('/api/capabilities/rinks/:rink/orders', async (c) =>
    c.json(await listOrders(db, c.req.param('rink'))),
  )
}
