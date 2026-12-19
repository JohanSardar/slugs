import { z } from 'zod'
import type { DB } from '../../packages/db/index.ts'
import { capabilities } from '../../packages/machines/control.ts'
import { grantControl } from '../../packages/tools/mac.ts'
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
  app.put('/api/capabilities/mac/:machine/:slug', async (c) => {
    const { control } = z
      .object({ control: z.array(z.enum(capabilities)) })
      .parse(await c.req.json())
    return c.json({
      control: await grantControl(db, c.req.param('machine'), c.req.param('slug'), control),
    })
  })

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
