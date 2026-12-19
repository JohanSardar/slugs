import { basename } from 'node:path'
import { z } from 'zod'
import { seal, unseal } from '../../packages/access/index.ts'
import { desktopRun as launch, id, Problem, secret, type DB } from '../../packages/db/index.ts'
import { machineList, startBridge, type RunningBridge } from '../../packages/machines/index.ts'
import { folderIdentity as identity, resolveRootFolder } from '../../packages/machines/path.ts'
import type { App } from './models.ts'
import { closeLink } from './links.ts'

const live = new Map<string, RunningBridge>()
let closing = false

const selection = z.strictObject({
  type: z.literal('desktop:folder'),
  request: z.string(),
  device: z.string(),
  folder: z.string(),
  resume: z.strictObject({ id: z.string(), version: z.int() }).optional(),
})

const changed = 'This link changed. Review the latest access in Connections and try again.'
async function share(db: DB, { device, folder, resume }: z.infer<typeof selection>) {
  const key = resume ? resume.id : id()
  const path = await resolveRootFolder(folder)
  const root = await identity(path)
  if (resume) {
    const saved = await db.first(
      `select desktop_folder from machines where id=$1 and version=$2 and desktop_folder is not null
       and desktop_run is distinct from $3`,
      [key, resume.version, launch],
    )
    if (!saved) throw new Problem(changed)
    let original
    try {
      original = JSON.parse(unseal(saved.desktop_folder, key + ':folder'))
    } catch {
      throw new Problem('Restore the original Instance vault key to use these saved grants.')
    }
    if (original.root !== root)
      throw new Problem(
        'Choose the original folder to use these grants. To share a different folder, add it separately.',
      )
  }
  const token = secret()
  const bridge = await startBridge({
    folder: path,
    port: 0,
    token,
    // Replacing a directory at its old path must not transfer its grants.
    checkRoot: async (current) => (await identity(current).catch(() => undefined)) === root,
  })
  try {
    await machineList({ url: bridge.url, token }, '')
    const values = [
      key,
      basename(path) || path,
      bridge.url,
      seal(token, key),
      seal(JSON.stringify({ path, device, root }), key + ':folder'),
      launch,
    ]
    await db.tx(async (tx) => {
      if (
        !(await tx.first('select id from devices where id=$1 and revoked is null for share', [
          device,
        ]))
      )
        throw new Problem('Pair this Mac again before sharing a folder.')
      if (resume) {
        // Keep the actual grants. Prepared actions belong to the previous listener.
        if (
          !(await tx.first(
            `update machines set name=$2,url=$3,encrypted=$4,desktop_folder=$5,desktop_run=$6,
             version=version+1,grant_versions='{}'
           where id=$1 and version=$7 and desktop_folder is not null and desktop_run is distinct from $6 returning id`,
            [...values, resume.version],
          ))
        )
          throw new Problem(changed)
      } else {
        await tx.all(
          'insert into machines(id,name,url,encrypted,desktop_folder,desktop_run) values($1,$2,$3,$4,$5,$6)',
          values,
        )
      }
      if (closing || !process.connected) throw new Error()
      live.set(key, bridge)
      tx.emit('machine.connected', {}, { machine: key })
    })
    return { id: key }
  } catch (error) {
    await closeFolder(key, bridge)
    throw error
  }
}

export async function closeFolder(key: string, bridge = live.get(key)) {
  if (!bridge) return
  if (live.get(key) === bridge) live.delete(key)
  await bridge.close()
}

const stop = `update machines set url='',encrypted='',desktop_run=null,version=version+1,
  grant_versions='{}' where desktop_run=$1`

export function desktopFolders(app: App, db: DB) {
  // Stop works from any paired client, for a local folder or one shared from a remote Mac.
  app.post('/api/machines/:id/stop', async (c) => {
    const key = c.req.param('id')
    const { version } = z.strictObject({ version: z.int() }).parse(await c.req.json())
    const bridge = live.get(key)
    await db.tx(async (tx) => {
      if (
        !(await tx.first(
          `update machines set url='',encrypted='',desktop_run=null,link_secret=null,version=version+1,
             grant_versions='{}' where id=$1 and version=$2
             and (desktop_run=$3 or link_secret is not null) returning id`,
          [key, version, launch ?? null],
        ))
      )
        throw new Problem(changed, 409)
      tx.emit('machine.stopped', {}, { machine: key })
    })
    await closeFolder(key, bridge)
    closeLink(key, 4001)
    return c.json({ ok: true })
  })
  if (!launch || !process.connected) return
  // Only the supervised app has this IPC channel. No HTTP request can pick
  // a folder, start a listener or reactivate a saved grant.
  process.on('message', async (message) => {
    const result = selection.safeParse(message)
    if (!result.success || closing) return
    const response = await share(db, result.data).catch((error) => ({
      error:
        error instanceof Problem
          ? error.message
          : 'Couldn’t open this folder. Check Mac permissions and try again.',
    }))
    if (process.connected)
      process.send?.({ type: 'desktop:folder', request: result.data.request, response })
  })
}

export async function closeFolders(db: DB) {
  closing = true
  await Promise.all([...live].map(([key, bridge]) => closeFolder(key, bridge)))
  // Even after a crash or a backup restore, a different launch never uses an old address.
  if (launch) await db.all(stop, [launch])
}
