import { createHash } from 'node:crypto'
import { fstatSync, linkSync, lstatSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { home, id, type Tx } from '../db/index.ts'
import { spentOneOff } from '../routines/index.ts'
import type {
  Chat,
  LibraryFile,
  Memory,
  Message,
  Part,
  Ref,
  Rink,
  Rule,
} from '../contracts/index.ts'
import { blobName, block, check, file, read, syncDirectory } from './index.ts'

type Profile = Omit<Rink, 'id' | 'revision'>
type History = { revision: number; data: Profile; created: string }
type Draft = { chat: string; body: string; parts: Part[]; updated: string }
type Entry = Pick<LibraryFile, 'file' | 'name' | 'chat' | 'pinned' | 'folder' | 'created'>
type Version = Pick<LibraryFile, 'file' | 'version' | 'hash' | 'bytes' | 'mime' | 'created'>
export type Selection = { memory: boolean; temporary: boolean }
export type RinkCopy = {
  profile: Rink & { created: string }
  history: History[]
  chats: Chat[]
  messages: Omit<Message, 'seq' | 'run'>[]
  drafts: Draft[]
  memories: Pick<Memory, 'id' | 'rink' | 'body' | 'source' | 'created'>[]
  routines: (Rule & { created: string; spent_at?: string | null })[]
  files: Entry[]
  versions: Version[]
  omitted: Record<string, number>
}

export async function ownRink(tx: Tx, key: string, selection: Selection) {
  const owner = [key]
  const profile = await tx.first<RinkCopy['profile']>(
    `select id,name,mark,model,effort,helper_model,check_model,fallbacks,auto_models,mode,mind,shares,contacts,
      coalesce(to_jsonb(rinks)->>'group_description','') as group_description,revision,created::text
      from rinks where id=$1`,
    owner,
  )
  check(profile, 'No such Rink in this Instance.')
  const chats = await tx.all<Chat>(
    `select id,title,members,kind,origin,branch,temporary,created::text from chats
      where members=array[$1::text] and kind<>'group' order by created`,
    owner,
  )
  const scope = [chats.map((c) => c.id), key]
  const files = await tx.all<Entry>(
    'select id as file,chat,name,pinned,folder,created::text from files where chat=any($1) and rink=$2',
    scope,
  )
  const excluded = await tx.one<Record<string, number>>(
    `select
    (select count(*)::int from chats where $2=any(members) and id<>all($1)) as "sharedChats",
    (select count(*)::int from messages where chat in (select id from chats where $2=any(members) and id<>all($1))) as "sharedMessages",
    (select count(*)::int from drafts where chat in (select id from chats where $2=any(members) and id<>all($1))) as "sharedDrafts",
    (select count(*)::int from files where rink=$2 and chat<>all($1)) as "sharedFiles",
    (select count(*)::int from versions v join files f on f.id=v.file where f.rink=$2 and f.chat<>all($1)) as "sharedVersions",
    (select count(*)::int from routines where rink=$2 and chat<>all($1)) as "sharedRoutines",
    (select count(*)::int from runs where rink=$2) as runs,
    (select count(*)::int from computers where owner=$2 or $2=any(members)) as computers,
    (select count(*)::int from harness_grants where rink=$2) as "harnessGrants",
    (select coalesce(sum(jsonb_array_length(to_jsonb(m)->'readers')),0)::int
       from memories m where rink=$2) as "memoryGrants",
    (select count(*)::int from machines where grants ? $2) as "machineGrants",
    (select count(*)::int from connections c where grants ? $2 or inherits_connection(c,$2)) as "connectorGrants"`,
    scope,
  )
  return selectRink(
    {
      profile,
      chats,
      files,
      omitted: { ...excluded, shares: profile.shares.length, contacts: profile.contacts.length },
      history: await tx.all<History>(
        'select revision,data,created::text from config_history where rink=$1 order by revision',
        owner,
      ),
      messages: await tx.all<RinkCopy['messages'][number]>(
        `select id,chat,rink,role,body,parts,choice,reply,pinned,bookmarked,created::text
      from messages where chat=any($1) and (rink is null or rink=$2) order by seq`,
        scope,
      ),
      drafts: await tx.all<Draft>(
        'select chat,body,parts,updated::text from drafts where chat=any($1)',
        [scope[0]],
      ),
      memories: await tx.all<RinkCopy['memories'][number]>(
        'select id,rink,body,source,created::text from memories where rink=$1',
        owner,
      ),
      routines: await tx.all<RinkCopy['routines'][number]>(
        `select id,rink,chat,title,instruction,trigger,zone,enabled,next_at::text,last_at::text,created::text,
               to_jsonb(routines)->>'model' model,to_jsonb(routines)->>'effort' effort,
               to_jsonb(routines)->>'computer' computer,
               to_jsonb(routines)->>'starts_at' starts_at,to_jsonb(routines)->>'ends_at' ends_at,
               to_jsonb(routines)->>'spent_at' spent_at
        from routines where chat=any($1) and rink=$2`,
        scope,
      ),
      versions: await tx.all<Version>(
        'select file,version,hash,bytes,mime,created::text from versions where file=any($1) order by file,version',
        [files.map((f) => f.file)],
      ),
    },
    selection,
  )
}

const memoryFiles = ['MEMORY.md', 'USER.md']
function counts(data: RinkCopy) {
  return {
    profileRevisions: data.history.length,
    chats: data.chats.length,
    temporaryChats: data.chats.filter((c) => c.temporary).length,
    messages: data.messages.length,
    drafts: data.drafts.length,
    memories: data.memories.length,
    privateMindFiles: memoryFiles.filter((name) => Object.hasOwn(data.profile.mind, name)).length,
    revisionsWithPrivateMind: data.history.filter((h) =>
      memoryFiles.some((f) => Object.hasOwn(h.data.mind, f)),
    ).length,
    files: data.files.length,
    versions: data.versions.length,
    routines: data.routines.length,
    enabledRoutines: data.routines.filter((r) => r.enabled).length,
    routinesNeedingComputer: data.routines.filter((r) => r.computer).length,
  }
}

export function preview(data: RinkCopy) {
  return {
    name: data.profile.name,
    mode: data.profile.mode,
    included: counts(data),
    excluded: data.omitted,
    scope:
      'Independent copy. No shared conversations, devices, accounts, Computer access, grants, pending work or Run history. Use an Instance restore to recover them.',
    privacy:
      'Free text, instructions, files and conversation history can still contain private facts or pasted secrets.',
    schedules: data.routines.some((r) => r.enabled)
      ? 'Preserving enabled Routines can run due work immediately after import.'
      : 'No enabled Routines.',
  }
}

// Project twice: once before writing any export bytes, then again with fresh IDs and
// the receiving operator's choices. An external reference can never bind to a local ID.
export function selectRink(
  data: RinkCopy,
  selection: Selection,
  importing?: 'preserve' | 'disabled',
) {
  const before = counts(data)
  const prior = data.profile.id
  const fresh = (key: string) => (importing ? id() : key)
  const rink = fresh(prior)
  function sanitize(p: Profile) {
    // Copies made before migration 016 have no public Group description.
    p.group_description ??= ''
    p.shares = []
    p.contacts = []
    if (!selection.memory) for (const name of memoryFiles) delete p.mind[name]
  }
  sanitize(data.profile)
  data.profile.id = rink
  for (const h of data.history) sanitize(h.data)
  data.chats = data.chats.filter(
    (c) => selection.temporary || (!c.temporary && c.kind !== 'temporary'),
  )
  const chats = new Map(data.chats.map((c) => [c.id, fresh(c.id)]))
  data.messages = data.messages.filter((m) => chats.has(m.chat))
  data.drafts = data.drafts.filter((d) => chats.has(d.chat))
  data.files = data.files.filter((f) => chats.has(f.chat))
  data.routines = data.routines.filter((r) => chats.has(r.chat))
  if (!selection.memory) data.memories = []
  const messages = new Map(data.messages.map((m) => [m.id, fresh(m.id)]))
  const files = new Map(data.files.map((f) => [f.file, fresh(f.file)]))
  data.versions = data.versions.filter((v) => files.has(v.file))
  const versions = new Set(data.versions.map((v) => JSON.stringify([v.file, v.version])))
  let detached = 0
  function source(key: string | null) {
    if (key === null) return null
    const mapped = messages.get(key)
    if (!mapped) detached++
    return mapped ?? null
  }
  for (const c of data.chats) {
    check(c.members.length === 1 && c.members[0] === prior && c.kind !== 'group')
    c.id = chats.get(c.id)!
    c.members = [rink]
    c.origin = source(c.origin)
  }
  for (const f of data.files) {
    f.file = files.get(f.file)!
    f.chat = chats.get(f.chat)!
  }
  for (const v of data.versions) v.file = files.get(v.file)!
  for (const m of data.memories) {
    m.id = fresh(m.id)
    m.rink = rink
    m.source = source(m.source)
  }
  for (const r of data.routines) {
    r.id = fresh(r.id)
    r.rink = rink
    r.chat = chats.get(r.chat)!
    // Preserve the restriction without granting access to any local Computer.
    if (r.computer) r.computer = id()
    r.spent_at ??= spentOneOff(r)?.toISOString()
    if (importing === 'disabled') {
      r.enabled = false
      r.next_at = null
    }
  }
  function remap(ref: Ref) {
    if (!versions.has(JSON.stringify([ref.file, ref.version]))) return false
    ref.file = files.get(ref.file)!
    return true
  }
  function image(x: { image?: Ref }) {
    if (x.image && !remap(x.image)) {
      detached++
      delete x.image
    }
  }
  const positions = new Map<string, number[]>()
  for (const row of [...data.messages, ...data.drafts]) {
    row.chat = chats.get(row.chat)!
    const parts: Part[] = []
    const indexes: number[] = []
    for (const p of row.parts) {
      let text: string | undefined
      indexes.push(parts.length)
      if (p.type === 'mention') {
        if (p.rink === prior) p.rink = rink
        else text = p.label
      } else if (p.type === 'file') {
        if (!remap(p))
          text = [p.label ?? 'File version ' + p.version, p.note].filter(Boolean).join(' · ')
      } else if (p.type === 'quote') {
        const linked = messages.get(p.message)
        if (linked) p.message = linked
        else text = [p.label, p.text, p.note].filter(Boolean).join(' · ')
      } else if (p.type === 'story') {
        image(p)
        p.stops?.forEach(image)
      } else if (p.type === 'explore' || p.type === 'estimate') p.items.forEach(image)
      if (text === undefined) parts.push(p)
      else {
        row.body += (row.body ? '\n' : '') + text
        detached++
      }
    }
    if ('id' in row) positions.set(row.id, indexes)
    row.parts = parts
  }
  for (const m of data.messages) {
    m.id = messages.get(m.id)!
    if (m.rink !== null) m.rink = rink
    const part = m.reply ? positions.get(m.reply)?.[m.choice?.part ?? -1] : undefined
    if (m.choice) m.choice = part === undefined ? null : { part, option: m.choice.option }
    m.reply = source(m.reply)
  }
  const after = counts(data)
  for (const name of Object.keys(before) as (keyof typeof before)[])
    data.omitted[name] = (data.omitted[name] ?? 0) + before[name] - after[name]
  data.omitted.detachedLinks = (data.omitted.detachedLinks ?? 0) + detached
  return data
}

export function libraryDirectory(relative = 'library') {
  const path = join(home, relative)
  mkdirSync(path, { recursive: true, mode: 0o700 })
  check(lstatSync(path).isDirectory(), 'Unsafe Library directory.')
  return path
}

function installBlobs(stage: string, versions: Version[]) {
  const objects = new Map(versions.map((v) => [v.hash, v.bytes]))
  const root = libraryDirectory()
  function verify(path: string, hash: string, size: number) {
    file(path, false, (fd) => {
      const message = 'The destination has a damaged Library object.'
      check(fstatSync(fd).size === size, message)
      const digest = createHash('sha256')
      for (let i = 0; i < size; i += block) digest.update(read(fd, Math.min(block, size - i)))
      check(digest.digest('hex') === hash, message)
    })
  }

  // Check existing objects before exposing any new bytes. Never unlink a
  // published hash on failure because another writer may already reference it.
  const missing = []
  for (const [hash, size] of objects) {
    const name = blobName(hash)
    const path = join(home, name)
    libraryDirectory(dirname(name))
    const existing = lstatSync(path, { throwIfNoEntry: false })
    if (existing) {
      check(existing.isFile(), 'A destination Library object is linked or is not a regular file.')
      verify(path, hash, size)
    } else missing.push({ name, path, hash, size })
  }
  const changed = new Set<string>()
  for (const { name, path, hash, size } of missing) {
    try {
      linkSync(join(stage, name), path)
      changed.add(dirname(path))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      verify(path, hash, size)
    }
  }
  for (const dir of changed) syncDirectory(dir)
  if (changed.size) syncDirectory(root)
}

export async function insertRink(tx: Tx, data: RinkCopy, stage: string, signal?: AbortSignal) {
  const p = data.profile
  const main = data.chats.filter((c) => c.kind === 'main')
  check(main.length === 1)
  // Only the columns named here can transfer. Let PostgreSQL allocate message
  // sequence numbers in source order and enforce every local constraint.
  const insert = async (table: string, columns: string, records: object[]) => {
    if (records.length)
      await tx.all(
        `insert into ${table} (${columns}) select ${columns} from
       json_populate_recordset(null::${table},$1::json) with ordinality order by ordinality`,
        [JSON.stringify(records)],
      )
  }
  await insert(
    'rinks',
    'id,name,mark,model,effort,helper_model,check_model,fallbacks,auto_models,mode,mind,group_description,revision,created',
    // Copies made before automatic selection existed leave it off.
    [{ ...p, auto_models: p.auto_models ?? [] }],
  )
  await insert('computers', 'id,name,location,owner', [
    { id: id(), name: p.name + '’s Computer', location: 'unconfigured', owner: p.id },
  ])
  await insert(
    'config_history',
    'id,rink,revision,actor,data,created',
    data.history.map((h) => ({ ...h, id: id(), rink: p.id, actor: 'import' })),
  )
  await insert('chats', 'id,title,members,kind,origin,branch,temporary,created', data.chats)
  await insert(
    'messages',
    'id,chat,rink,role,body,parts,choice,reply,pinned,bookmarked,created',
    data.messages,
  )
  await insert('drafts', 'chat,body,parts,updated', data.drafts)
  await insert('memories', 'id,rink,body,source,created', data.memories)
  await insert(
    'files',
    'id,rink,chat,name,pinned,folder,created',
    data.files.map((f) => ({ ...f, id: f.file, rink: p.id })),
  )
  await insert('versions', 'file,version,hash,bytes,mime,created', data.versions)
  await insert(
    'routines',
    'id,rink,chat,title,instruction,trigger,zone,enabled,next_at,last_at,created,computer,model,effort,starts_at,ends_at,spent_at',
    data.routines,
  )
  signal?.throwIfAborted()
  installBlobs(stage, data.versions)
  tx.emit('rink.saved', {}, { rink: p.id, revision: p.revision })
  return { rink: p.id, chat: main[0].id }
}
