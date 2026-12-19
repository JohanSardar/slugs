import { z } from 'zod'
import type { DB } from '../../packages/db/index.ts'
import { capabilities } from '../../packages/machines/control.ts'
import { grantControl } from '../../packages/tools/mac.ts'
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
}
