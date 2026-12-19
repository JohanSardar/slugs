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
import type { App } from './models.ts'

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
}
