import { parseArgs } from 'node:util'
import { withInstance } from '../backup/database.ts'
import { BackupError } from '../backup/index.ts'
import { Problem } from '../db/index.ts'
import { apply, ExtensionError, list, load, preview, type Plan, type Server } from './index.ts'

const usage = `Usage: node packages/extensions/cli.ts COMMAND
  list [--rink RINK_ID]
  install SOURCE --rink RINK_ID [--preview]
  update SOURCE --rink RINK_ID [--preview]
  remove EXTENSION_ID --rink RINK_ID [--preview]

SOURCE    A ZIP path, - for a ZIP on standard input, or github:OWNER/REPO@COMMIT[/FOLDER]
          with a rinkie-extension.json or a Grok plugin (.grok-plugin/plugin.json)
List Rinks with node scripts/backup.ts list-rinks. See docs/extensions.md.`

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
  if (e instanceof ExtensionError || e instanceof BackupError || e instanceof Problem)
    console.error(e.message)
  else console.error('Extension command failed:', (e as Error).message)
  process.exitCode = 1
})
