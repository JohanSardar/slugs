import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { Output, registry } from '../agent/effects.ts'
import type { Job } from '../agent/work.ts'
import { catalog } from '../connectors/catalog.ts'
import { setupEntries } from '../connectors/setup.ts'
import type { Chat } from '../contracts/index.ts'
import { id, Problem, type Tx } from '../db/index.ts'
import {
  applyIn,
  download,
  ExtensionError,
  github,
  inspectArchive,
  list,
  previewIn,
  type Listing,
  type Package,
  type Plan,
} from './index.ts'
import { listMarketplaces, marketplaceSource, searchMarketplaces } from './marketplaces.ts'

// A Rink finds, inspects and proposes plugins for itself. Every install, update
// or removal from chat waits for the owner's approval card, whatever the Rink's
// mode. Installing grants no account access: MCP servers are only listed.

/** The owner's approval card. The package itself stays in plugin_proposals. */
export type PluginProposal = {
  target: 'plugin'
  mode: 'install' | 'update' | 'remove'
  // Read by the generic approval card: label · tool, then args.
  tool: 'install_plugin' | 'update_plugin' | 'remove_plugin'
  label: string
  args: Record<string, string>
  proposal?: string
  rink: string
  id: string
  plan: Plan
  plugin?: { name: string; version: string; source: string }
}
type Add = ReturnType<typeof registry>['add']
export type RequestApproval = (
  tx: Tx,
  j: Job,
  call: string,
  question: string,
  action: PluginProposal,
) => Promise<{ waiting: string }>

const problem = async <T>(work: () => Promise<T>) => {
  try {
    return await work()
  } catch (e) {
    if (e instanceof ExtensionError) throw new Problem(e.message)
    throw e
  }
}
const pinned = z
  .string()
  .trim()
  .regex(github, 'Use a github:OWNER/REPO@COMMIT[/FOLDER] source from find_plugins.')

async function fetchSource(source: string) {
  return problem(async () => {
    const { bytes, folder } = await download(source)
    return inspectArchive(bytes, source, folder)
  })
}

const listingValue = (l: Listing) => ({
  marketplace: l.name,
  plugins: l.plugins.map((p) => ({
    name: p.name,
    description: p.description,
    source: p.source,
    unavailable: p.reason,
  })),
})
const describe = (pkg: Package) => ({
  id: pkg.manifest.id,
  name: pkg.manifest.name,
  version: pkg.manifest.version,
  description: pkg.details.description,
  author: pkg.details.author,
  homepage: pkg.details.homepage,
  source: pkg.source,
  permissions: pkg.manifest.permissions,
  mcpServers: pkg.details.servers,
  access: 'Installing connects none of these servers and grants no account access.',
  notInstalled: pkg.details.skipped,
})
const summary = (plan: Plan) => {
  const by = (a: string) =>
    plan.changes
      .filter((c) => c.action === a)
      .map((c) => c.file)
      .join(', ')
  return Object.fromEntries(
    [
      ['Adds', by('add')],
      ['Updates', by('update')],
      ['Removes', by('remove')],
      ['Keeps edited', by('keep edited')],
    ].filter(([, v]) => v),
  )
}

/** Only an owner's own message in a lasting chat with one Rink may propose changes. */
const eligible = (j: Job, chat: Chat) =>
  j.kind === 'chat' &&
  !j.parent &&
  !!j.origin &&
  !chat.temporary &&
  (chat.kind === 'main' || chat.kind === 'chat')

export function registerPlugins(add: Add, j: Job, chat: Chat, request: RequestApproval) {
  if (!eligible(j, chat)) return
  add(
    'find_plugins',
    'Search the plugin marketplaces the owner saved, plugins installed on you, and apps in the Connections catalog. Plugins add skills; their MCP servers and every app still need the owner to connect them in Connections. An empty query lists every saved plugin.',
    z.strictObject({ query: z.string().optional() }),
    async (tx, v): Promise<Output> => {
      const words = (v.query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
      const match = (...t: (string | undefined)[]) =>
        words.length > 0 && words.every((w) => t.join(' ').toLowerCase().includes(w))
      const saved = await listMarketplaces(tx)
      return {
        value: {
          marketplaces: saved.map((m) => ({
            name: m.name,
            source: marketplaceSource(m),
            commit: m.sha,
            refreshed: m.refreshed,
          })),
          plugins: (await searchMarketplaces(tx, v.query)).map((p) => ({
            name: p.name,
            description: p.description,
            marketplace: p.marketplace.name,
            source: p.source,
            unavailable: p.reason,
          })),
          installed: (await list(tx, j.rink)).map((p) => ({
            id: p.id,
            name: p.name,
            version: p.version,
            source: p.source,
          })),
          apps: [
            ...catalog
              .filter((a) => match(a.name, a.description, a.category))
              .map((a) => ({ name: a.name, description: a.description, connect: 'Connections' })),
            ...setupEntries
              .filter((a) => match(a.name, a.description, a.category))
              .map((a) => ({
                name: a.name,
                description: a.description,
                connect:
                  a.connect.kind === 'account-url'
                    ? `Custom MCP server in Connections with the account address. ${a.connect.where}`
                    : `Unavailable: ${a.connect.reason}`,
                requirements: [...a.requirements, ...a.unsupported],
              })),
          ],
          ...(!saved.length && {
            note: 'No marketplace is saved. The owner adds one in Connections → Plugins. A pinned github:OWNER/REPO@COMMIT source can still be inspected.',
          }),
        },
      }
    },
  )
  add(
    'inspect_plugin',
    "Read a plugin or marketplace at a pinned GitHub commit without changing anything: its files, declared permissions, MCP servers, skipped parts and exactly what installing it on you would change. Give file to read one file's text.",
    z.strictObject({ source: pinned, file: z.string().optional() }),
    async (tx, v, _call, found: Package | Listing | undefined): Promise<Output> => {
      if (!found) throw new Problem('The plugin could not be read. Try again.')
      if ('plugins' in found) return { value: listingValue(found) }
      const exists = await tx.first('select 1 from extensions where rink=$1 and id=$2', [
        j.rink,
        found.manifest.id,
      ])
      const mode = exists ? 'update' : 'install'
      const plan = await problem(() => previewIn(tx, mode, j.rink, found.manifest.id, found))
      if (v.file !== undefined && !(v.file in found.files))
        throw new Problem(`The plugin has no ${v.file}. Use a path from files.`)
      return {
        value: {
          ...describe(found),
          files: Object.entries(found.files).map(([file, body]) => ({
            file,
            bytes: Buffer.byteLength(body),
          })),
          ...(v.file !== undefined && { file: v.file, content: found.files[v.file] }),
          wouldChange: { mode, changes: plan.changes, conflicts: plan.conflicts },
        },
      }
    },
    (_db, v) => fetchSource(v.source),
  )
  add(
    'propose_plugin',
    'Ask the owner to install, update or remove a plugin on you. Rinkie shows the exact file changes for approval and acts only if the owner approves. Installing connects no account and grants no access.',
    z.strictObject({
      action: z.enum(['install', 'update', 'remove']),
      source: z
        .string()
        .trim()
        .optional()
        .describe('For install and update: a github:OWNER/REPO@COMMIT source from find_plugins'),
      id: z.string().trim().min(1).optional().describe('For remove: the installed plugin ID'),
    }),
    async (tx, v, call, found: Package | Listing | undefined): Promise<Output> => {
      if (v.action === 'remove') {
        if (!v.id) throw new Problem('Remove needs id: an installed plugin ID from find_plugins.')
        const plan = await problem(() => previewIn(tx, 'remove', j.rink, v.id!))
        const action: PluginProposal = {
          target: 'plugin',
          mode: 'remove',
          tool: 'remove_plugin',
          label: plan.rinkName,
          args: { Plugin: `${v.id} ${plan.from ?? ''}`.trim(), ...summary(plan) },
          rink: j.rink,
          id: v.id,
          plan,
        }
        return request(tx, j, call, `Remove ${v.id} from ${plan.rinkName}?`, action)
      }
      if (!v.source || !github.test(v.source))
        throw new Problem(
          'Give the github:OWNER/REPO@COMMIT source of the plugin from find_plugins.',
        )
      if (!found) throw new Problem('The plugin could not be read. Try again.')
      if ('plugins' in found)
        throw new Problem('This source is a marketplace. Choose one plugin source from it.')
      const m = found.manifest
      const exists = await tx.first('select 1 from extensions where rink=$1 and id=$2', [
        j.rink,
        m.id,
      ])
      if (v.action === 'install' && exists)
        throw new Problem(`${m.id} is already installed. Propose an update instead.`)
      if (v.action === 'update' && !exists)
        throw new Problem(`${m.id} is not installed. Propose an install instead.`)
      const plan = await problem(() => previewIn(tx, v.action, j.rink, m.id, found))
      if (plan.conflicts.length)
        return {
          value: {
            error: 'Nothing was proposed. These files block the change.',
            conflicts: plan.conflicts,
          },
        }
      if (plan.changes.every((c) => c.action === 'unchanged'))
        return { value: { unchanged: `${m.name} ${m.version} is already installed as proposed.` } }
      const key = id()
      await tx.all('insert into plugin_proposals(id,run,package) values ($1,$2,$3)', [
        key,
        j.id,
        found,
      ])
      const servers = found.details.servers.map((s) => `${s.name} ${s.url ?? s.command}`).join(', ')
      const action: PluginProposal = {
        target: 'plugin',
        mode: v.action,
        tool: v.action === 'install' ? 'install_plugin' : 'update_plugin',
        label: plan.rinkName,
        args: {
          Plugin: m.name === m.id ? m.name : `${m.name} (${m.id})`,
          Version: plan.from ? `${plan.from} → ${m.version}` : m.version,
          Source: found.source,
          ...summary(plan),
          Permissions: m.permissions.length ? m.permissions.join(', ') : 'None',
          ...(servers && {
            'MCP servers': `${servers}. Not connected. Connect them in Connections.`,
          }),
          ...(found.details.skipped.length && {
            'Not installed': found.details.skipped.join(', '),
          }),
        },
        proposal: key,
        rink: j.rink,
        id: m.id,
        plan,
        plugin: { name: m.name, version: m.version, source: found.source },
      }
      const question =
        v.action === 'install'
          ? `Install ${m.name} ${m.version} on ${plan.rinkName}?`
          : `Update ${m.name} on ${plan.rinkName}?`
      return request(tx, j, call, question, action)
    },
    (_db, v) =>
      v.action !== 'remove' && v.source && github.test(v.source)
        ? fetchSource(v.source)
        : Promise.resolve(undefined),
  )
}

const stale = {
  error: "The Rink's files or plugins changed after the proposal. Nothing changed.",
}

/** Run inside the owner's approval: apply exactly the reviewed plan, or nothing. */
export async function approvePlugin(tx: Tx, j: Job, action: PluginProposal) {
  if (action.rink !== j.rink) return stale
  let pkg: Package | undefined
  if (action.mode !== 'remove') {
    const row = await tx.first<{ package: Package }>(
      'select package from plugin_proposals where id=$1 and run=$2',
      [action.proposal, j.id],
    )
    if (!row) return stale
    pkg = row.package
  }
  try {
    const now = await previewIn(tx, action.mode, action.rink, action.id, pkg)
    // Stored JSON does not keep key order, so compare the plans as sets.
    const same = (p: Plan) => ({
      from: p.from ?? null,
      changes: p.changes.map((c) => `${c.action} ${c.file}`).sort(),
      conflicts: [...p.conflicts].sort(),
    })
    if (!isDeepStrictEqual(same(now), same(action.plan))) return stale
    await applyIn(tx, action.mode, action.rink, action.id, pkg)
  } catch (error) {
    if (error instanceof ExtensionError) return { ...stale, error: error.message }
    throw error
  }
  if (action.proposal) await tx.all('delete from plugin_proposals where id=$1', [action.proposal])
  const done = { install: 'Installed', update: 'Updated', remove: 'Removed' }[action.mode]
  return {
    saved: `${done} ${action.id}. The files are already in your Mind.`,
    ...(pkg?.details.servers.length && {
      mcpServers: pkg.details.servers,
      access:
        'Installing connected nothing. The owner connects these servers in Connections and grants them.',
    }),
  }
}
