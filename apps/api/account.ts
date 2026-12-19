import type { App } from './models.ts'
import { z } from 'zod'
import { type DB, Problem, id } from '../../packages/db/index.ts'
import { seal } from '../../packages/access/index.ts'
import {
  connectorFailure,
  credential,
  markRejected,
  type LinkedAccount,
} from '../../packages/tools/connections.ts'
import { discover, invoke } from '../../packages/connectors/index.ts'
import { ConnectorError } from '../../packages/connectors/http.ts'
import { machineList } from '../../packages/machines/index.ts'
import { closeFolder } from './folders.ts'
import { closeLink } from './links.ts'
const text = z.string().trim().min(1)
export function accountRoutes(app: App, db: DB) {
  app.patch('/api/connections/:id/approval', async (c) => {
    const account = c.req.param('id')
    const { askFirst } = z.strictObject({ askFirst: z.boolean() }).parse(await c.req.json())
    await db.tx(async (tx) => {
      const updated = await tx.first(
        'update connections set ask_first=$2 where id=$1 returning id',
        [account, askFirst],
      )
      if (!updated) throw new Problem('This connection was removed.', 404)
      tx.emit('connection.changed', {}, { account, askFirst })
    })
    return c.json({ ok: true })
  })
  app.post('/api/connections/:id/refresh', async (c) => {
    const a = await db.one<LinkedAccount>('select * from connections where id=$1', [
      c.req.param('id'),
    ])
    if (a.kind !== 'mcp' || !a.url) return c.json({ ok: true })
    const token = await credential(db, a, c.req.raw.signal)
    const caps = await discover({ url: a.url, token }, c.req.raw.signal).catch(async (error) => {
      if (error instanceof ConnectorError) {
        await db.tx(async (tx) => {
          c.req.raw.signal.throwIfAborted()
          const changed = await tx.first(
            'update connections set error=$2 where id=$1 and version=$3 and error is distinct from $2 returning id',
            [a.id, error.message, a.version],
          )
          if (changed) tx.emit('connection.changed', {}, { account: a.id })
        })
      }
      return connectorFailure(error)
    })
    await db.tx(async (tx) => {
      await tx.one(
        `update connections set capabilities=$2,version=version+1,error=null
         where id=$1 and version=$3 returning id`,
        [a.id, JSON.stringify(caps), a.version],
      )
      tx.emit('connection.changed', {}, { account: a.id })
    })
    return c.json({ ok: true })
  })
  app.post('/api/connections/:id/read', async (c) => {
    const a = await db.one<LinkedAccount>('select * from connections where id=$1', [
      c.req.param('id'),
    ])
    const { tool, args } = z
      .object({ tool: text, args: z.record(text, z.unknown()) })
      .parse(await c.req.json())
    if (!a.url || !a.capabilities.find((cap) => cap.name === tool && cap.readOnly))
      throw new Problem('Choose a read-only action.')
    const token = await credential(db, a, c.req.raw.signal)
    return c.json({
      result: await invoke({ url: a.url, token }, tool, args, c.req.raw.signal).catch(
        async (error) => {
          await markRejected(db, a.id, token, error)
          return connectorFailure(error)
        },
      ),
    })
  })
  app.post('/api/machines', async (c) => {
    const { name, url, token } = z
      .object({ name: text, url: z.url(), token: text })
      .parse(await c.req.json())
    const endpoint = new URL(url)
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
      throw new Problem('Use the token field for pairing.')
    const key = id()
    try {
      await machineList({ url, token }, '', c.req.raw.signal)
    } catch {
      throw new Problem('Check that the Machine is reachable and its token is current.')
    }
    await db.tx(async (tx) => {
      await tx.all('insert into machines(id,name,url,encrypted) values($1,$2,$3,$4)', [
        key,
        name,
        url,
        seal(token, key),
      ])
      tx.emit('machine.connected', {}, { machine: key })
    })
    return c.json({ id: key })
  })
  const stale = () => new Problem('Access changed. Reload and review the latest grants.', 409)
  // An app gives every personal Slug access or none. Reads run and changes follow its approval setting.
  app.patch('/api/connections/:id', async (c) => {
    const account = c.req.param('id')
    const { personalAccess, version } = z
      .strictObject({ personalAccess: z.boolean(), version: z.int() })
      .parse(await c.req.json())
    await db.tx(async (tx) => {
      const updated = await tx.first(
        `update connections set personal_access=$2, revoked_personal='{}',
           grants=array(select unnest(grants) except select id from owner_personal_slugs),
           version=version+1
         where id=$1 and version=$3 and kind='mcp' returning id`,
        [account, personalAccess, version],
      )
      if (!updated) throw stale()
      tx.emit('access.changed', {}, { table: 'connections', account, personalAccess })
    })
    return c.json({ ok: true })
  })
  // A folder grant is read only or read and write.
  app.patch('/api/machines/:id', async (c) => {
    const account = c.req.param('id')
    const { grants, version } = z
      .strictObject({ grants: z.record(text, z.enum(['read', 'write'])), version: z.int() })
      .parse(await c.req.json())
    const list = Object.keys(grants)
    await db.tx(async (tx) => {
      if ((await tx.all('select id from slugs where id=any($1)', [list])).length !== list.length)
        throw new Problem('Unknown Slug')
      const updated = await tx.first(
        'update machines set grants=$2,version=version+1 where id=$1 and version=$3 returning id',
        [account, grants, version],
      )
      if (!updated) throw stale()
      tx.emit('access.changed', {}, { table: 'machines', account, grants })
    })
    return c.json({ ok: true })
  })
  for (const table of ['connections', 'machines'] as const) {
    app.delete(`/api/${table}/:id`, async (c) => {
      await db.tx(async (tx) => {
        await tx.all('delete from ' + table + ' where id=$1', [c.req.param('id')])
        tx.emit('access.removed', {}, { table, account: c.req.param('id') })
      })
      if (table === 'machines') {
        await closeFolder(c.req.param('id'))
        closeLink(c.req.param('id'), 4002)
      }
      return c.json({ ok: true })
    })
  }
}
