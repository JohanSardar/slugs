import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { z } from 'zod'
import { digest, type DB, type Query, type Tx } from '../db/index.ts'
import { saveProfile } from '../db/workspace.ts'

export class ExtensionError extends Error {}
const fail = (message: string): never => {
  throw new ExtensionError(message)
}

export const MANIFEST = 'rinkie-extension.json'
// The same Rink files configure_rink may write: a template's SOUL.md and AGENTS.md, and skills.
const mindFile = z
  .string()
  .refine(
    (f) => f === 'SOUL.md' || f === 'AGENTS.md' || /^skills\/[^/\\]*[^/\\\s][^/\\]*$/.test(f),
    'Use SOUL.md, AGENTS.md or skills/<name>.',
  )
const manifest = z.strictObject({
  format: z.literal(1),
  id: z.string().regex(/^[a-z0-9][a-z0-9.-]*$/, 'Use lowercase letters, digits, dots and dashes.'),
  name: z.string().trim().min(1),
  version: z.string().trim().min(1),
  description: z.string().optional(),
  // Rink text files cannot use tools or accounts. Rinkie grants no extension permissions yet.
  permissions: z.array(z.string()).max(0, 'Rinkie cannot grant extension permissions yet.'),
  files: z.array(mindFile).min(1),
})
export type Manifest = z.output<typeof manifest>
/** An MCP server that a plugin names. Installing never connects it. */
export type Server = { name: string; url?: string; command?: string }
export type Details = {
  format: 'rinkie' | 'grok'
  description?: string
  author?: string
  homepage?: string
  servers: Server[]
  // Plugin parts Rinkie does not install, such as hooks or binary assets.
  skipped: string[]
}
export type Package = {
  manifest: Manifest
  files: Record<string, string>
  source: string
  details: Details
}
/** A marketplace lists plugins. Each entry is another source or a folder of the same archive. */
export type Listing = {
  name: string
  plugins: {
    name: string
    description?: string
    source?: string
    folder?: string
    reason?: string
  }[]
}
export type Installed = {
  id: string
  name: string
  version: string
  source: string
  rink: string
  installed: Date
  // Content hash of each file as installed, to recognise later edits by the owner or a Rink.
  files: Record<string, string>
  details: Partial<Details>
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
const PLUGIN = ['.grok-plugin/plugin.json', '.cursor-plugin/plugin.json']
const MARKET = ['.grok-plugin/marketplace.json', '.cursor-plugin/marketplace.json']
const clean = (path: string) => {
  const parts = path.split('/').filter((p) => p && p !== '.')
  if (parts.includes('..')) fail(`${path} leaves the plugin folder.`)
  return parts.join('/')
}
const dirOf = (name: string, file: string) => name.slice(0, -file.length)
const issues = (file: string, error: z.ZodError) =>
  fail(
    `${file}: ` +
      error.issues.map((i) => `${i.path.join('.') || 'manifest'}: ${i.message}`).join('; '),
  )

/** Read an extension, a Grok plugin or a plugin marketplace from a ZIP archive. */
export function inspectArchive(bytes: Uint8Array, source: string, folder = ''): Package | Listing {
  let all: Record<string, Uint8Array>
  try {
    all = unzipSync(bytes)
  } catch {
    return fail('The source is not a ZIP archive.')
  }
  const names = Object.keys(all).filter((n) => !n.endsWith('/'))
  // A GitHub download wraps the repository in one top folder.
  const tops = new Set(names.map((n) => (n.includes('/') ? n.split('/')[0] + '/' : '')))
  const top = tops.size === 1 && !tops.has('') ? [...tops][0]! : ''
  const base = folder ? top + clean(folder) + '/' : top
  const inside = names.filter((n) => n.startsWith(base))
  const text = (name: string) => {
    const data = all[name] ?? fail(`The archive has no ${name.slice(top.length)}.`)
    try {
      return utf8.decode(data)
    } catch {
      return fail(`${name.slice(top.length)} is not UTF-8 text.`)
    }
  }
  const json = (name: string): unknown => {
    const body = text(name)
    try {
      return JSON.parse(body)
    } catch {
      return fail(`${name.slice(top.length)} is not valid JSON.`)
    }
  }
  const own = folder
    ? inside.filter((n) => n === base + MANIFEST)
    : names.filter((n) => n === MANIFEST || /^[^/]+\/rinkie-extension\.json$/.test(n))
  if (own.length > 1) fail(`Put exactly one ${MANIFEST} at the archive root or in one folder.`)
  if (own.length === 1) return rinkie(dirOf(own[0]!, MANIFEST), text, json, source)
  const roots = [
    ...new Set(
      inside.flatMap((n) =>
        PLUGIN.filter((f) => n === base + f || n.endsWith('/' + f)).map((f) => dirOf(n, f)),
      ),
    ),
  ].filter((r) => !folder || r === base)
  if (roots.length === 1) return grok(roots[0]!, inside, text, json, source)
  const market = MARKET.map((f) => base + f).find((f) => f in all)
  if (market) return listing(json(market), source, folder)
  if (roots.length > 1)
    fail(
      'This archive has several plugins. Choose one folder: ' +
        roots.map((r) => r.slice(top.length, -1)).join(', ') +
        '.',
    )
  return fail(`Put ${MANIFEST} or .grok-plugin/plugin.json in the archive.`)
}

type Read = (name: string) => string
type Json = (name: string) => unknown

function rinkie(prefix: string, text: Read, json: Json, source: string): Package {
  const parsed = manifest.safeParse(json(prefix + MANIFEST))
  if (!parsed.success) issues(MANIFEST, parsed.error)
  const m = parsed.data!
  if (new Set(m.files).size !== m.files.length) fail(`${MANIFEST} lists a file twice.`)
  const files: Record<string, string> = {}
  for (const f of m.files) {
    files[f] = text(prefix + f)
    // An empty Rink file means removal, so it cannot be installed.
    if (!files[f].trim()) fail(`${f} is empty.`)
  }
  const details: Details = {
    format: 'rinkie',
    description: m.description,
    servers: [],
    skipped: [],
  }
  return { manifest: m, files, source, details }
}

// The plugin.json fields Rinkie reads. Other fields stay in the archive.
const pluginJson = z.looseObject({
  name: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]*$/, 'Use lowercase letters, digits, dots and dashes.'),
  displayName: z.string().trim().min(1).optional(),
  version: z.string().optional(),
  description: z.string().optional(),
  author: z.union([z.string(), z.looseObject({ name: z.string().optional() })]).optional(),
  homepage: z.string().optional(),
  repository: z.union([z.string(), z.looseObject({ url: z.string().optional() })]).optional(),
  skills: z.union([z.string(), z.array(z.string())]).optional(),
  mcpServers: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
})
const serverJson = z.looseObject({
  url: z.string().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
})
const web = (url?: string) => (url && /^https?:\/\//.test(url) ? url : undefined)

// Grok Bot installs a plugin's skills and MCP servers. Rinkie adds the skills to
// the Rink and lists the servers for the owner to connect.
function grok(root: string, names: string[], text: Read, json: Json, source: string): Package {
  const where = PLUGIN.map((f) => root + f).find((f) => names.includes(f))!
  const parsed = pluginJson.safeParse(json(where))
  if (!parsed.success) issues('plugin.json', parsed.error)
  const m = parsed.data!
  const files: Record<string, string> = {}
  const unsupported: string[] = []
  for (const dir of m.skills === undefined ? ['skills'] : [m.skills].flat().map(clean)) {
    const own = root + (dir ? dir + '/' : '')
    const found = names.includes(own + 'SKILL.md')
      ? [[own + 'SKILL.md', dir.split('/').pop()]]
      : names.map((n) => [
          n,
          n.startsWith(own) && /^([^/]+)\/SKILL\.md$/.exec(n.slice(own.length))?.[1],
        ])
    for (const [file, skill] of found) {
      if (!skill || !file) continue
      if (`skills/${skill}.md` in files) fail(`Two skills are named ${skill}.`)
      const body = text(file)
      if (!body.trim()) fail(`${file.slice(root.length)} is empty.`)
      files[`skills/${skill}.md`] = body
      // Keep accompanying text in Mind without indexing every reference as
      // a separate skill. Even scripts are inert text, never install commands.
      const folder = dirOf(file, 'SKILL.md')
      for (const name of names) {
        if (name === file || !name.startsWith(folder)) continue
        const relative = name.slice(folder.length)
        const path = `skill-resources/${skill}/${relative}`
        if (relative !== clean(relative)) fail(`Invalid resource path: ${relative}`)
        try {
          const content = text(name)
          if (!content.includes('\0')) {
            files[path] = content
            continue
          }
        } catch (error) {
          if (!(error instanceof ExtensionError)) throw error
        }
        unsupported.push(name.slice(root.length))
      }
    }
  }
  let table: unknown =
    typeof m.mcpServers === 'string'
      ? json(root + clean(m.mcpServers))
      : (m.mcpServers ?? (names.includes(root + '.mcp.json') ? json(root + '.mcp.json') : {}))
  if (table && typeof table === 'object' && 'mcpServers' in table) table = table.mcpServers
  const servers = Object.entries(z.record(z.string(), serverJson).catch({}).parse(table)).map(
    ([name, s]): Server =>
      s.url
        ? { name, url: s.url }
        : { name, command: [s.command ?? '', ...(s.args ?? [])].join(' ').trim() },
  )
  const skipped = ['hooks', 'commands', 'agents', 'lspServers', 'outputStyles'].filter(
    (k) => k in m || names.some((n) => n.startsWith(root + k + '/')),
  )
  skipped.push(...unsupported)
  if (!Object.keys(files).length && !servers.length)
    fail('This plugin has no skills or MCP servers that Rinkie can use.')
  const author = typeof m.author === 'string' ? m.author : m.author?.name
  const repository = typeof m.repository === 'string' ? m.repository : m.repository?.url
  return {
    manifest: {
      format: 1,
      id: m.name,
      name: m.displayName ?? m.name,
      version: m.version ?? '',
      description: m.description,
      permissions: [],
      files: Object.keys(files),
    },
    files,
    source,
    details: {
      format: 'grok',
      description: m.description,
      author,
      homepage: web(m.homepage) ?? web(repository),
      servers,
      skipped,
    },
  }
}

const entry = z.looseObject({
  name: z.string(),
  description: z.string().optional(),
  source: z.union([
    z.string(),
    z.looseObject({
      source: z.string().optional(),
      type: z.string().optional(),
      url: z.string().optional(),
      repo: z.string().optional(),
      sha: z.string().optional(),
      path: z.string().optional(),
    }),
  ]),
})
const gitHubUrl = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/

function listing(raw: unknown, source: string, folder: string): Listing {
  const parsed = z
    .looseObject({ name: z.string().optional(), plugins: z.array(z.unknown()) })
    .safeParse(raw)
  if (!parsed.success) fail('marketplace.json has no plugins list.')
  const pinned = github.test(source)
  const plugins = parsed.data!.plugins.flatMap((item): Listing['plugins'] => {
    const e = entry.safeParse(item)
    if (!e.success) return []
    const { name, description, source: s } = e.data
    const local =
      typeof s === 'string' ? s : s.type === 'local' || s.source === 'local' ? s.path : undefined
    if (local !== undefined) {
      const path = clean(folder + '/' + local)
      return [
        pinned
          ? { name, description, source: at(source, path) }
          : { name, description, folder: path },
      ]
    }
    if (typeof s === 'string') return []
    const gh =
      gitHubUrl.exec(s.url ?? '') ?? (s.repo ? /^([\w.-]+)\/([\w.-]+)$/.exec(s.repo) : null)
    if (!gh)
      return [{ name, description, reason: 'Rinkie installs plugins from GitHub or this archive.' }]
    if (!/^[0-9a-f]{40}$/.test(s.sha ?? ''))
      return [{ name, description, reason: 'This entry is not pinned to a commit.' }]
    return [
      { name, description, source: at(`github:${gh[1]}/${gh[2]}@${s.sha}`, clean(s.path ?? '')) },
    ]
  })
  return { name: parsed.data!.name ?? 'Marketplace', plugins }
}

/** Read an extension or plugin from a ZIP archive. A marketplace must name one plugin. */
export function readArchive(bytes: Uint8Array, source: string, folder = ''): Package {
  const found = inspectArchive(bytes, source, folder)
  if ('plugins' in found)
    fail(
      'This is a marketplace. Install one of its plugins:\n' +
        found.plugins.map((p) => `  ${p.name}  ${p.source ?? p.folder ?? p.reason}`).join('\n'),
    )
  return found as Package
}

export const github = /^github:([\w.-]+)\/([\w.-]+)@([0-9a-f]{40})(?:\/([\w./-]+))?$/
const at = (source: string, path: string) => {
  const [, owner, repo, commit] = github.exec(source)!
  return `github:${owner}/${repo}@${commit}` + (path ? '/' + path : '')
}

/** Download github:OWNER/REPO@COMMIT, optionally followed by /FOLDER. */
export async function download(source: string) {
  const gh = github.exec(source)
  if (!gh) return fail('Use github:OWNER/REPO@COMMIT with the full 40-character commit.')
  const url = `https://codeload.github.com/${gh[1]}/${gh[2]}/zip/${gh[3]}`
  const res = await fetch(url, { redirect: 'error' }).catch(() =>
    fail('GitHub could not be reached.'),
  )
  if (!res.ok) fail(`GitHub returned ${res.status} for that repository and commit.`)
  return { bytes: new Uint8Array(await res.arrayBuffer()), folder: gh[4] ? clean(gh[4]) : '' }
}

/** Load a ZIP path, `-` for a ZIP on standard input, or github:OWNER/REPO@COMMIT[/FOLDER]. */
export async function load(source: string): Promise<Package> {
  if (source.startsWith('github:')) {
    const { bytes, folder } = await download(source)
    return readArchive(bytes, source, folder)
  }
  let bytes: Uint8Array
  try {
    bytes = readFileSync(source === '-' ? 0 : source)
  } catch {
    return fail('The source file could not be read.')
  }
  return readArchive(bytes, source === '-' ? 'standard input' : source)
}

export function list(db: Query, rink?: string) {
  return db.all<Installed>(
    'select * from extensions where ($1::text is null or rink=$1) order by installed,rink,id',
    [rink ?? null],
  )
}

export type Change = {
  file: string
  action: 'add' | 'update' | 'unchanged' | 'remove' | 'keep edited'
}
export type Plan = {
  rink: string
  rinkName: string
  id: string
  from?: string
  to?: string
  permissions: string[]
  changes: Change[]
  conflicts: string[]
}

export type Mode = 'install' | 'update' | 'remove'
async function plan(tx: Tx, mode: Mode, rink: string, id: string, pkg?: Package) {
  const row = await tx.first<{ name: string; mind: Record<string, string> }>(
    'select name,mind from rinks where id=$1 for update',
    [rink],
  )
  if (!row) fail('Unknown Rink. List Rinks with node packages/extensions/cli.ts list-rinks.')
  const prior = await tx.first<Installed>('select * from extensions where rink=$1 and id=$2', [
    rink,
    id,
  ])
  if (mode === 'install' && prior) fail(`${id} is already installed. Use update.`)
  if (mode !== 'install' && !prior) fail(`${id} is not installed on this Rink.`)
  const mind = { ...row!.mind }
  const owned = (f: string) => prior?.files[f]
  const edited = (f: string) => f in mind && digest(mind[f]!) !== owned(f)
  const p: Plan = {
    rink,
    rinkName: row!.name,
    id,
    from: prior?.version,
    to: pkg?.manifest.version,
    permissions: pkg?.manifest.permissions ?? [],
    changes: [],
    conflicts: [],
  }
  const next = pkg?.files ?? {}
  for (const [f, body] of Object.entries(next)) {
    if (!(f in mind)) p.changes.push({ file: f, action: 'add' })
    else if (!owned(f)) p.conflicts.push(`${f} already exists and was not installed by ${id}.`)
    else if (mind[f] === body) p.changes.push({ file: f, action: 'unchanged' })
    else if (edited(f)) p.conflicts.push(`${f} was edited after installation.`)
    else p.changes.push({ file: f, action: 'update' })
  }
  for (const f of Object.keys(prior?.files ?? {}).filter((f) => !(f in next) && f in mind)) {
    if (!edited(f)) p.changes.push({ file: f, action: 'remove' })
    else if (mode === 'remove') p.changes.push({ file: f, action: 'keep edited' })
    else p.conflicts.push(`${f} was edited after installation and is no longer in ${id}.`)
  }
  return { p, mind }
}

/** Show what install, update or removal would change, without changing anything. */
export function preview(db: DB, mode: Mode, rink: string, id: string, pkg?: Package) {
  return db.tx(async (tx) => (await plan(tx, mode, rink, id, pkg)).p)
}
export async function previewIn(tx: Tx, mode: Mode, rink: string, id: string, pkg?: Package) {
  return (await plan(tx, mode, rink, id, pkg)).p
}

export function apply(db: DB, mode: Mode, rink: string, id: string, pkg?: Package) {
  return db.tx((tx) => applyIn(tx, mode, rink, id, pkg))
}

/** Apply inside the caller's transaction, such as an owner's approval in chat. */
export async function applyIn(tx: Tx, mode: Mode, rink: string, id: string, pkg?: Package) {
  const { p, mind } = await plan(tx, mode, rink, id, pkg)
  if (p.conflicts.length) fail('Nothing changed.\n' + p.conflicts.join('\n'))
  for (const c of p.changes) {
    if (c.action === 'remove') delete mind[c.file]
    if (c.action === 'add' || c.action === 'update') mind[c.file] = pkg!.files[c.file]!
  }
  if (p.changes.some((c) => c.action !== 'unchanged' && c.action !== 'keep edited'))
    // Records a Rink revision in config_history like any other settings change.
    await saveProfile(tx, `extension:${id}`, { mind }, rink)
  if (mode === 'remove') {
    await tx.all('delete from extensions where rink=$1 and id=$2', [rink, id])
  } else {
    const files = Object.fromEntries(Object.entries(pkg!.files).map(([f, b]) => [f, digest(b)]))
    await tx.all(
      `insert into extensions(rink,id,name,version,source,files,details) values ($1,$2,$3,$4,$5,$6,$7)
         on conflict (rink,id) do update set name=excluded.name,version=excluded.version,
           source=excluded.source,files=excluded.files,details=excluded.details,
           installed=excluded.installed`,
      [rink, id, pkg!.manifest.name, pkg!.manifest.version, pkg!.source, files, pkg!.details],
    )
  }
  return p
}
