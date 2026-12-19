import { parseArgs } from 'node:util'
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
} from 'node:fs'
import { join } from 'node:path'
import { database, home, Problem, type DB } from '../db/index.ts'
import { apply, ExtensionError, list, load, preview, type Plan, type Server } from './index.ts'

const embedded = 'Use the running Instance home and its matching PostgreSQL database.'
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ExtensionError(message)
}
function file<T>(path: string, read: (fd: number) => T) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    check(fstatSync(fd).isFile(), embedded)
    return read(fd)
  } finally {
    closeSync(fd)
  }
}
const readKey = (path: string) => {
  const key = file(path, (fd) => readFileSync(fd, 'utf8').trim())
  check(/^[0-9a-f]{64}$/.test(key), embedded)
  return key
}

async function withInstance<T>(work: (db: DB) => Promise<T>) {
  const root = realpathSync.native(home)
  const directory = join(root, 'postgres')
  const local = lstatSync(directory, { throwIfNoEntry: false })
  check(!local || local.isDirectory(), embedded)
  const discover = !process.env.DATABASE_URL
  if (discover) {
    check(local, embedded)
    // Read the running server's data directory and port, never guess a service port.
    check(
      lstatSync(join(directory, 'postmaster.pid'), { throwIfNoEntry: false })?.isFile(),
      embedded,
    )
    const pid = file(join(directory, 'postmaster.pid'), (fd) =>
      readFileSync(fd, 'utf8').split('\n'),
    )
    check(realpathSync.native(pid[1]) === directory && /^\d+$/.test(pid[3]), embedded)
    const key = readKey(join(root, 'postgres.key'))
    process.env.DATABASE_URL = `postgresql://rinkie:${key}@127.0.0.1:${pid[3]}/postgres`
  }
  const db = database()
  try {
    if (local) {
      const row = await db.one(
        "select current_setting('data_directory') as directory, current_database() as name",
      )
      check(row.name === 'postgres' && realpathSync.native(row.directory) === directory, embedded)
    }
    return await work(db)
  } finally {
    if (discover) delete process.env.DATABASE_URL
    await db.close()
  }
}

const usage = `Usage: node packages/extensions/cli.ts COMMAND
  list [--rink RINK_ID]
  install SOURCE --rink RINK_ID [--preview]
  update SOURCE --rink RINK_ID [--preview]
  remove EXTENSION_ID --rink RINK_ID [--preview]

SOURCE    A ZIP path, - for a ZIP on standard input, or github:OWNER/REPO@COMMIT[/FOLDER]
          with a rinkie-extension.json or a Grok plugin (.grok-plugin/plugin.json)
List Rinks with node packages/extensions/cli.ts list-rinks. See docs/extensions.md.`

function show(p: Plan, done: boolean, servers: Server[] = []) {
  const version = p.from && p.to ? `${p.from} → ${p.to}` : (p.to ?? p.from)
  console.log(`${p.id} ${version} on ${p.rinkName} (${p.rink})`)
  console.log(`Permissions: ${p.permissions.length ? p.permissions.join(', ') : 'none'}`)
  for (const c of p.changes) console.log(`  ${c.action.padEnd(11)} ${c.file}`)
  for (const c of p.conflicts) console.log(`  conflict    ${c}`)
  for (const s of servers)
    console.log(`  MCP server  ${s.name} ${s.url ?? s.command} (connect it in Connections)`)
  if (!done && !p.conflicts.length) console.log('Preview only. Nothing changed.')
  if (done) console.log('Done.')
}

process.umask(0o077)
async function main() {
  const { values: v, positionals } = parseArgs({
    options: {
      rink: { type: 'string' },
      preview: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  })
  const [action, target, ...extra] = positionals
  if (action === 'list-rinks' && !target && !v.rink && !v.preview && !v.help)
    return console.log(
      JSON.stringify(
        await withInstance((db) => db.all('select id,name from rinks order by created')),
        null,
        2,
      ),
    )
  if (v.help) return console.log(usage)
  if (action === 'list' && !target && !v.preview)
    return console.log(JSON.stringify(await withInstance((db) => list(db, v.rink)), null, 2))
  if (!['install', 'update', 'remove'].includes(action!) || !target || extra.length || !v.rink)
    throw new ExtensionError(usage)
  const mode = action as 'install' | 'update' | 'remove'
  const pkg = mode === 'remove' ? undefined : await load(target)
  const id = pkg?.manifest.id ?? target
  const rink = v.rink
  const plan = await withInstance((db) => (v.preview ? preview : apply)(db, mode, rink, id, pkg))
  show(plan, !v.preview, pkg?.details.servers)
  if (v.preview && plan.conflicts.length) process.exitCode = 1
}
main().catch((e: unknown) => {
  if (e instanceof ExtensionError || e instanceof Problem) console.error(e.message)
  else console.error('Extension command failed:', (e as Error).message)
  process.exitCode = 1
})
