import { id, type Query } from '../db/index.ts'
import { download, ExtensionError, inspectArchive, type Listing } from './index.ts'

// A saved marketplace follows a GitHub repository. Each refresh reads the listing
// at one commit, so every entry it offers is still pinned. Saving or refreshing
// installs nothing and grants no account access.
export type Marketplace = {
  id: string
  repo: string
  ref: string | null
  folder: string
  name: string
  sha: string
  plugins: Listing['plugins']
  added: Date
  refreshed: Date
}

const fail = (message: string): never => {
  throw new ExtensionError(message)
}
const sourcePattern =
  /^(?:github:|https:\/\/github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:@([\w.-]+))?(?:\/([\w./-]*))?$/

/** github:OWNER/REPO[@BRANCH, TAG or COMMIT][/FOLDER], or https://github.com/OWNER/REPO. */
export function parseSource(source: string) {
  const m = sourcePattern.exec(source.trim())
  if (!m)
    return fail(
      'Use github:OWNER/REPO, optionally followed by @BRANCH, @TAG or @COMMIT and /FOLDER.',
    )
  const folder = (m[4] ?? '').split('/').filter(Boolean)
  if (folder.includes('..') || folder.includes('.')) fail('The folder leaves the repository.')
  return { repo: `${m[1]}/${m[2]}`, ref: m[3] ?? null, folder: folder.join('/') }
}

export const marketplaceSource = (m: Pick<Marketplace, 'repo' | 'ref' | 'folder'>) =>
  `github:${m.repo}${m.ref ? '@' + m.ref : ''}${m.folder ? '/' + m.folder : ''}`

/** The commit a branch, tag or the default branch points to now. */
async function resolve(repo: string, ref: string | null) {
  if (ref && /^[0-9a-f]{40}$/.test(ref)) return ref
  const res = await fetch(
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref ?? 'HEAD')}`,
    {
      redirect: 'error',
      headers: { accept: 'application/vnd.github.sha', 'user-agent': 'rinkie' },
    },
  ).catch(() => fail('GitHub could not be reached.'))
  if (res.status === 404 || res.status === 422)
    fail(`GitHub has no ${ref ? `branch, tag or commit ${ref} in` : 'commits in'} ${repo}.`)
  if (!res.ok) fail(`GitHub returned ${res.status} for ${repo}.`)
  const sha = (await res.text()).trim()
  return /^[0-9a-f]{40}$/.test(sha) ? sha : fail('GitHub did not return a commit.')
}

/** Read the marketplace at the commit its source points to now. */
async function read(repo: string, ref: string | null, folder: string) {
  const sha = await resolve(repo, ref)
  const pinned = `github:${repo}@${sha}`
  const { bytes } = await download(pinned)
  const found = inspectArchive(bytes, pinned, folder)
  if (!('plugins' in found))
    fail(
      `${found.manifest.name} is a plugin, not a marketplace. Install it from ${pinned}${folder ? '/' + folder : ''}.`,
    )
  return { sha, listing: found as Listing }
}

export function listMarketplaces(db: Query) {
  return db.all<Marketplace>('select * from plugin_marketplaces order by added,id')
}

export async function addMarketplace(db: Query, source: string, signal?: AbortSignal) {
  const { repo, ref, folder } = parseSource(source)
  const known = await db.first(
    'select 1 from plugin_marketplaces where repo=$1 and ref is not distinct from $2 and folder=$3',
    [repo, ref, folder],
  )
  if (known) fail('This marketplace is already saved. Refresh it instead.')
  const { sha, listing } = await read(repo, ref, folder)
  signal?.throwIfAborted()
  const row = await db.first<Marketplace>(
    `insert into plugin_marketplaces(id,repo,ref,folder,name,sha,plugins) values ($1,$2,$3,$4,$5,$6,$7)
       on conflict do nothing returning *`,
    [id(), repo, ref, folder, listing.name, sha, JSON.stringify(listing.plugins)],
  )
  return row ?? fail('This marketplace is already saved. Refresh it instead.')
}

/** Read the listing again at the commit its branch or tag points to now. */
export async function refreshMarketplace(db: Query, key: string, signal?: AbortSignal) {
  const saved = await db.first<Marketplace>('select * from plugin_marketplaces where id=$1', [key])
  if (!saved) return fail('This marketplace is not saved.')
  const { sha, listing } = await read(saved.repo, saved.ref, saved.folder)
  signal?.throwIfAborted()
  const row = await db.first<Marketplace>(
    `update plugin_marketplaces set name=$2,sha=$3,plugins=$4,refreshed=now() where id=$1 returning *`,
    [key, listing.name, sha, JSON.stringify(listing.plugins)],
  )
  if (!row) return fail('This marketplace was removed.')
  return { marketplace: row, changed: sha !== saved.sha, previous: saved.sha }
}

/** Forget a marketplace. Plugins installed from it stay installed. */
export async function removeMarketplace(db: Query, key: string) {
  const row = await db.first('delete from plugin_marketplaces where id=$1 returning id', [key])
  if (!row) fail('This marketplace is not saved.')
}

export type Found = Listing['plugins'][number] & {
  marketplace: { id: string; name: string; sha: string }
}

/** Plugins in saved marketplaces whose name or description contains every word of the query. */
export async function searchMarketplaces(db: Query, query = '') {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (...text: (string | undefined)[]) => {
    const haystack = text.join(' ').toLowerCase()
    return words.every((w) => haystack.includes(w))
  }
  return (await listMarketplaces(db)).flatMap((m) =>
    m.plugins
      .filter((p) => matches(p.name, p.description, m.name))
      .map((p): Found => ({ ...p, marketplace: { id: m.id, name: m.name, sha: m.sha } })),
  )
}
