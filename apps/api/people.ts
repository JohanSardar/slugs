import { setCookie } from 'hono/cookie'
import type { Context } from 'hono'
import { z } from 'zod'
import type { App } from './models.ts'
import {
  type DB,
  type Query,
  type Tx,
  digest,
  id,
  Problem,
  secret,
} from '../../packages/db/index.ts'
import { saveProfile } from '../../packages/db/workspace.ts'
import { copyMessages } from '../../packages/db/branch.ts'
import type { Chat, InstanceState, Message, Rink } from '../../packages/contracts/index.ts'

export type Role = 'owner' | 'member'
/** What one person may reach. Workspaces decide which Rinks; Rinks decide which conversations. */
export type Scope = {
  person: string
  /** The Instance owner also manages Computers, Machines, accounts and backups. */
  instanceOwner: boolean
  roles: Map<string, Role>
  personal: string
  rinks: Map<string, string>
  chats: Set<string>
}
export type WorkspaceSummary = {
  id: string
  name: string
  personal: boolean
  role: Role
  members: { person: string; name: string; role: Role }[]
  invites?: { id: string; name: string; role: Role; created: string }[]
}
export type PeopleState = {
  person: string
  workspaces: WorkspaceSummary[]
}

const text = z.string().trim().min(1)
const role = z.enum(['owner', 'member'])
const OWNER = 'owner'

export async function scopeFor(db: Query, device: string): Promise<Scope> {
  const { person } = await db.one<{ person: string }>('select person from devices where id=$1', [
    device,
  ])
  const memberships = await db.all<{ id: string; role: Role; personal: string | null }>(
    `select w.id,m.role,w.personal from workspace_members m join workspaces w on w.id=m.workspace
      where m.person=$1`,
    [person],
  )
  const roles = new Map(memberships.map((m) => [m.id, m.role]))
  const rinks = await db.all<{ id: string; workspace: string }>(
    'select id,workspace from rinks where workspace=any($1)',
    [[...roles.keys()]],
  )
  const chats = await db.all<{ id: string }>('select id from chats where members <@ $1::text[]', [
    rinks.map((r) => r.id),
  ])
  return {
    person,
    instanceOwner: person === OWNER,
    roles,
    personal: memberships.find((m) => m.personal === person)?.id ?? '',
    rinks: new Map(rinks.map((r) => [r.id, r.workspace])),
    chats: new Set(chats.map((c) => c.id)),
  }
}

// One lookup per request, shared by the guard and the route.
const scopes = new WeakMap<Request, Promise<Scope>>()
export function scope(c: Context, db: Query) {
  let found = scopes.get(c.req.raw)
  if (!found) scopes.set(c.req.raw, (found = scopeFor(db, c.get('device'))))
  return found
}

const hidden = () => new Problem('This is not in any of your Workspaces.', 404)
export function requireChat(s: Scope, chat: string) {
  if (!s.chats.has(chat)) throw hidden()
}
export function requireRink(s: Scope, rink: string, need?: Role) {
  const workspace = s.rinks.get(rink)
  if (!workspace) throw hidden()
  if (need === 'owner' && s.roles.get(workspace) !== 'owner')
    throw new Problem('Only owners of this Workspace can change its Rinks.', 403)
  return workspace
}
export function requireWorkspace(s: Scope, workspace: string, need?: Role) {
  const held = s.roles.get(workspace)
  if (!held) throw hidden()
  if (need === 'owner' && held !== 'owner')
    throw new Problem('Only owners of this Workspace can do this.', 403)
}
export async function requireMessage(db: Query, s: Scope, message: string) {
  const m = await db.first<Message & { author: string | null }>(
    'select * from messages where id=$1',
    [message],
  )
  if (!m || !s.chats.has(m.chat)) throw hidden()
  return m
}
export async function requireRun(db: Query, s: Scope, run: string) {
  const r = await db.first<{ chat: string }>('select chat from runs where id=$1', [run])
  if (!r || !s.chats.has(r.chat)) throw hidden()
}
/** Rinks in one conversation, its peers or its shared memory stay in one Workspace. */
export function sameWorkspace(s: Scope, rinks: string[]) {
  const places = new Set(rinks.map((r) => s.rinks.get(r) ?? '?'))
  if (places.size > 1 || places.has('?'))
    throw new Problem('Choose Rinks from the same Workspace.', 403)
}

/** The snapshot one person sees. Nothing from a Workspace they are not in. */
export async function visibleState(db: Query, state: InstanceState, s: Scope) {
  const chat = (row: { chat: string }) => s.chats.has(row.chat)
  const runs = state.runs.filter(chat)
  const runIds = new Set(runs.map((r) => r.id))
  const rink = (r: string) => s.rinks.has(r)
  const own = s.instanceOwner
    ? undefined
    : new Set(
        (await db.all<{ id: string }>('select id from devices where person=$1', [s.person])).map(
          (d) => d.id,
        ),
      )
  return {
    ...state,
    // A shared copy names its private original only to people who can open it.
    rinks: state.rinks
      .filter((r) => rink(r.id))
      .map((r) => {
        const from = (r as { shared_from?: string | null }).shared_from
        return from && !rink(from) ? { ...r, shared_from: 'private' } : r
      }),
    chats: state.chats.filter((c) => s.chats.has(c.id)),
    messages: state.messages.filter(chat),
    runs,
    decisions: state.decisions.filter((d) => runIds.has(d.run)),
    files: state.files.filter(chat),
    memories: state.memories
      .filter((m) => rink(m.rink) || m.readers.some(rink))
      .map((m) =>
        rink(m.rink)
          ? m
          : // Shared knowledge from a private Rink: the text, not where it came from.
            {
              ...m,
              rink: 'private',
              source: null,
              readers: m.readers.filter(rink),
              reader_revisions: Object.fromEntries(
                Object.entries(m.reader_revisions).filter(([r]) => rink(r)),
              ),
            },
      ),
    routines: state.routines.filter(chat),
    notices: state.notices.filter(chat),
    computers: state.computers.filter((c) => rink(c.owner) || c.members.some(rink)),
    connections: s.instanceOwner
      ? state.connections
      : // Accounts stay with the Instance owner. A member sees which ones the
        // Workspace's Rinks can use, never where they point.
        state.connections
          .filter((c) => Object.keys(c.grants).some(rink))
          .map((c) => ({
            ...c,
            url: null,
            providerLabel: undefined,
            grants: Object.fromEntries(Object.entries(c.grants).filter(([r]) => rink(r))),
          })),
    machines: s.instanceOwner ? state.machines : [],
    devices: own ? state.devices.filter((d) => own.has(d.id)) : state.devices,
    ...(await peopleState(db, s)),
  }
}

async function peopleState(db: Query, s: Scope): Promise<PeopleState> {
  const ids = [...s.roles.keys()]
  const rows = await db.all<{ id: string; name: string; personal: string | null }>(
    'select id,name,personal from workspaces where id=any($1) order by personal is null,created',
    [ids],
  )
  const members = await db.all<{ workspace: string; person: string; name: string; role: Role }>(
    `select m.workspace,m.person,p.name,m.role from workspace_members m join people p on p.id=m.person
      where m.workspace=any($1) order by m.role desc,m.added`,
    [ids],
  )
  const invites = await db.all<{
    id: string
    workspace: string
    name: string
    role: Role
    created: string
  }>(
    `select substr(digest,1,16) id,workspace,name,role,created from invites
      where workspace=any($1) and person is null order by created`,
    [ids.filter((w) => s.roles.get(w) === 'owner')],
  )
  return {
    person: s.person,
    workspaces: rows.map((w) => ({
      id: w.id,
      name: w.name,
      personal: w.personal === s.person,
      role: s.roles.get(w.id)!,
      members: members.filter((m) => m.workspace === w.id).map(({ workspace: _w, ...m }) => m),
      ...(s.roles.get(w.id) === 'owner'
        ? {
            invites: invites
              .filter((i) => i.workspace === w.id)
              .map(({ workspace: _w, ...i }) => i),
          }
        : {}),
    })),
  }
}

// Routes a member may call. Each one checks the Workspace itself. Everything
// else (Computers, Machines, accounts, models, backups, diagnostics, pairing)
// belongs to the Instance owner.
const memberRoutes: [string, RegExp][] = [
  ['GET', /^\/api\/(state|events|models|voice)$/],
  ['POST', /^\/api\/(voice|messages|chats|rinks|memories|routines|notices\/read)$/],
  ['PATCH', /^\/api\/(chats|messages|rinks)\/[^/]+$/],
  ['DELETE', /^\/api\/(messages|memories)\/[^/]+$/],
  ['POST', /^\/api\/messages\/[^/]+\/(revise|follow-up)$/],
  ['GET', /^\/api\/(runs\/[^/]+|rinks\/[^/]+\/history)$/],
  ['POST', /^\/api\/(runs\/[^/]+(\/steer)?|decisions\/[^/]+|routines\/[^/]+\/fire)$/],
  ['GET', /^\/api\/workspaces$/],
  ['POST', /^\/api\/workspaces(\/[^/]+\/(invites|rinks(\/[^/]+)?))?$/],
  ['POST', /^\/api\/people\/me\/devices$/],
  ['PATCH', /^\/api\/workspaces\/[^/]+(\/members\/[^/]+)?$/],
  ['DELETE', /^\/api\/workspaces\/[^/]+(\/members\/[^/]+|\/invites\/[^/]+)?$/],
  ['POST', /^\/api\/files$/],
  ['GET', /^\/api\/files\/[^/]+\/[^/]+$/],
]

export function memberGuard(app: App, db: DB) {
  app.use('/api/*', async (c, next) => {
    const s = await scope(c, db)
    if (s.instanceOwner) return next()
    const { method, path } = c.req
    if (method === 'DELETE' && path.startsWith('/api/devices/')) {
      const device = decodeURIComponent(path.split('/')[3])
      if (!(await db.first('select from devices where id=$1 and person=$2', [device, s.person])))
        throw new Problem('Choose one of your own devices.', 403)
      return next()
    }
    if (!memberRoutes.some(([m, route]) => m === method && route.test(path)))
      throw new Problem('Only the Instance owner can do this.', 403)
    // Library routes live elsewhere. Check the conversation a file belongs to.
    if (path === '/api/files') {
      const { chat, rink, file } = c.req.query()
      requireChat(s, chat ?? '')
      requireRink(s, rink ?? '')
      if (file) await requireFile(db, s, file)
    } else if (path.startsWith('/api/files/')) await requireFile(db, s, path.split('/')[3])
    return next()
  })
}
async function requireFile(db: Query, s: Scope, file: string) {
  const f = await db.first<{ chat: string }>('select chat from files where id=$1', [
    decodeURIComponent(file),
  ])
  if (!f || !s.chats.has(f.chat)) throw hidden()
}

async function createInvite(
  tx: Tx,
  s: Scope,
  input: { workspace: string; name: string; role: Role; person?: string },
) {
  const code = secret()
  await tx.all(
    'insert into invites(digest,workspace,person,name,role,invited_by) values($1,$2,$3,$4,$5,$6)',
    [digest(code), input.workspace, input.person ?? null, input.name, input.role, s.person],
  )
  tx.emit('workspace.changed', {}, { workspace: input.workspace })
  return code
}

/** Joining with an invitation code. Runs before device authentication. */
export function inviteRedemption(app: App, db: DB) {
  app.post('/api/redeem', async (c, next) => {
    const { code } = z.object({ code: z.string() }).parse(await c.req.json())
    const joined = await db.tx(async (tx) => {
      const invite = await tx.first<{
        workspace: string
        person: string | null
        name: string
        role: Role
      }>('delete from invites where digest=$1 returning workspace,person,name,role', [
        digest(code.trim()),
      ])
      if (!invite) return
      let person = invite.person
      if (!person) {
        person = id()
        const personal = id()
        await tx.all('insert into people(id,name) values($1,$2)', [person, invite.name])
        await tx.all("insert into workspaces(id,name,personal) values($1,'Personal',$2)", [
          personal,
          person,
        ])
        await tx.all(
          "insert into workspace_members(workspace,person,role) values($1,$2,'owner'),($3,$2,$4)",
          [personal, person, invite.workspace, invite.role],
        )
      }
      const token = secret()
      const device = id()
      await tx.all('insert into devices(id,name,digest,person) values($1,$2,$3,$4)', [
        device,
        invite.name,
        digest(token),
        person,
      ])
      tx.emit('workspace.changed', {}, { workspace: invite.workspace })
      return { token, device, workspace: invite.workspace }
    })
    if (!joined) return next()
    setCookie(c, 'rinkie', joined.token, {
      path: '/',
      httpOnly: true,
      sameSite: 'Strict',
      secure: c.req.header('origin')?.startsWith('https:'),
    })
    return c.json({ device: joined.device, workspace: joined.workspace })
  })
}

async function lastOwner(tx: Tx, workspace: string, person: string) {
  const owners = await tx.all<{ person: string }>(
    "select person from workspace_members where workspace=$1 and role='owner' for update",
    [workspace],
  )
  return owners.length === 1 && owners[0].person === person
}

// Instruction files a Workspace copy starts with. Everything else in the Mind
// stays with the private Rink unless its owner chooses it.
const PERSONALITY = 'SOUL.md'

/**
 * Shares chosen conversations and memories of a private Rink with its copy in a
 * Workspace. Conversations are copied once, as they are now. Memories stay
 * live: the copy reads them until the owner stops sharing them.
 */
async function shareKnowledge(
  tx: Tx,
  s: Scope,
  source: Rink,
  copy: string,
  input: { chats: string[]; memories?: string[] },
) {
  for (const key of new Set(input.chats)) {
    const from = await tx.first<Chat & { temporary: boolean }>(
      "select * from chats where id=$1 and members=array[$2] and kind in ('main','chat') and not temporary",
      [key, source.id],
    )
    if (!from || !s.chats.has(key)) throw new Problem('Choose one of this Rink’s conversations.')
    const title = from.kind === 'main' ? source.name + ' · Main chat' : from.title
    const to = await tx.one<Chat>(
      "insert into chats(id,title,members,kind) values($1,$2,$3,'chat') returning *",
      [id(), title, [copy]],
    )
    const rows = await tx.all<Message>(
      "select * from messages where chat=$1 and role<>'event' order by seq",
      [from.id],
    )
    await copyMessages(tx, from, to, rows)
    await tx.all(`update messages set rink=$2 where chat=$1 and rink=$3`, [to.id, copy, source.id])
    tx.emit('chat.created', { chat: to.id })
  }
  if (!input.memories) return
  const wanted = new Set(input.memories)
  const rows = await tx.all<{ id: string; readers: string[] }>(
    'select id,readers from memories where rink=$1 order by id for update',
    [source.id],
  )
  if ([...wanted].some((m) => !rows.some((r) => r.id === m)))
    throw new Problem('Choose memories of this Rink.')
  for (const m of rows) {
    const shared = m.readers.includes(copy)
    if (shared === wanted.has(m.id)) continue
    await tx.all(
      `update memories set readers=$2,
         reader_revisions=reader_revisions || jsonb_build_object($3::text,$4::text) where id=$1`,
      [m.id, shared ? m.readers.filter((r) => r !== copy) : [...m.readers, copy], copy, id()],
    )
    tx.emit(
      'memory.sharing',
      {},
      { rink: source.id, memory: m.id, recipient: copy, shared: !shared },
    )
  }
}

export function workspaceAdmin(app: App, db: DB) {
  app.get('/api/workspaces', async (c) => c.json(await peopleState(db, await scope(c, db))))
  app.post('/api/workspaces', async (c) => {
    const { name } = z.strictObject({ name: text }).parse(await c.req.json())
    const s = await scope(c, db)
    const key = id()
    await db.tx(async (tx) => {
      await tx.all('insert into workspaces(id,name) values($1,$2)', [key, name])
      await tx.all("insert into workspace_members(workspace,person,role) values($1,$2,'owner')", [
        key,
        s.person,
      ])
      tx.emit('workspace.changed', {}, { workspace: key })
    })
    return c.json({ id: key })
  })
  app.patch('/api/workspaces/:id', async (c) => {
    const { name } = z.strictObject({ name: text }).parse(await c.req.json())
    const key = c.req.param('id')
    requireWorkspace(await scope(c, db), key, 'owner')
    await db.tx(async (tx) => {
      await tx.all('update workspaces set name=$2 where id=$1 and personal is null', [key, name])
      tx.emit('workspace.changed', {}, { workspace: key })
    })
    return c.json({ ok: true })
  })
  app.delete('/api/workspaces/:id', async (c) => {
    const key = c.req.param('id')
    requireWorkspace(await scope(c, db), key, 'owner')
    await db.tx(async (tx) => {
      const w = await tx.one<{ personal: string | null }>(
        'select personal from workspaces where id=$1 for update',
        [key],
      )
      if (w.personal) throw new Problem('Your personal Workspace stays.', 409)
      // Rinkie has no Rink deletion yet, so a Workspace with Rinks keeps them.
      if (await tx.first('select from rinks where workspace=$1 limit 1', [key]))
        throw new Problem('This Workspace still has Rinks.', 409)
      await tx.all('delete from workspaces where id=$1', [key])
      tx.emit('workspace.changed', {}, { workspace: key })
    })
    return c.json({ ok: true })
  })
  app.post('/api/workspaces/:id/invites', async (c) => {
    const input = z.strictObject({ name: text, role }).parse(await c.req.json())
    const workspace = c.req.param('id')
    const s = await scope(c, db)
    requireWorkspace(s, workspace, 'owner')
    if (s.personal === workspace)
      throw new Problem('Invite people to a shared Workspace. Your personal one is yours alone.')
    return c.json({ code: await db.tx((tx) => createInvite(tx, s, { ...input, workspace })) })
  })
  app.delete('/api/workspaces/:id/invites/:invite', async (c) => {
    const workspace = c.req.param('id')
    requireWorkspace(await scope(c, db), workspace, 'owner')
    await db.tx(async (tx) => {
      await tx.all('delete from invites where workspace=$1 and substr(digest,1,16)=$2', [
        workspace,
        c.req.param('invite'),
      ])
      tx.emit('workspace.changed', {}, { workspace })
    })
    return c.json({ ok: true })
  })
  app.post('/api/people/me/devices', async (c) => {
    const { name } = z.strictObject({ name: text }).parse(await c.req.json())
    const s = await scope(c, db)
    return c.json({
      code: await db.tx((tx) =>
        createInvite(tx, s, { workspace: s.personal, name, role: 'owner', person: s.person }),
      ),
    })
  })
  app.patch('/api/workspaces/:id/members/:person', async (c) => {
    const { role: next } = z.strictObject({ role }).parse(await c.req.json())
    const workspace = c.req.param('id'),
      person = c.req.param('person')
    const s = await scope(c, db)
    requireWorkspace(s, workspace, 'owner')
    if (s.personal === workspace) throw new Problem('Your personal Workspace is yours alone.')
    await db.tx(async (tx) => {
      if (next === 'member' && (await lastOwner(tx, workspace, person)))
        throw new Problem('Make someone else an owner first.', 409)
      await tx.one(
        'update workspace_members set role=$3 where workspace=$1 and person=$2 returning person',
        [workspace, person, next],
      )
      tx.emit('workspace.changed', {}, { workspace })
    })
    return c.json({ ok: true })
  })
  app.delete('/api/workspaces/:id/members/:person', async (c) => {
    const workspace = c.req.param('id'),
      person = c.req.param('person')
    const s = await scope(c, db)
    // Anyone can leave. Only an owner removes someone else.
    requireWorkspace(s, workspace, person === s.person ? undefined : 'owner')
    if (
      s.personal === workspace ||
      (await db.first('select from workspaces where id=$1 and personal=$2', [workspace, person]))
    )
      throw new Problem('A personal Workspace keeps its person.', 409)
    await db.tx(async (tx) => {
      if (await lastOwner(tx, workspace, person))
        throw new Problem('Make someone else an owner first.', 409)
      await tx.all('delete from workspace_members where workspace=$1 and person=$2', [
        workspace,
        person,
      ])
      tx.emit('workspace.changed', {}, { workspace })
    })
    return c.json({ ok: true })
  })
  // Share an existing private Rink into a Workspace.
  app.post('/api/workspaces/:id/rinks', async (c) => {
    const input = z
      .strictObject({
        source: text,
        chats: z.array(text).default([]),
        memories: z.array(text).default([]),
        mind: z.array(text).default([]),
      })
      .parse(await c.req.json())
    const workspace = c.req.param('id')
    const s = await scope(c, db)
    requireWorkspace(s, workspace, 'owner')
    const home = requireRink(s, input.source, 'owner')
    if (home === workspace) throw new Problem('This Rink is already in this Workspace.')
    return c.json(
      await db.tx(async (tx) => {
        const source = await tx.one<Rink>('select * from rinks where id=$1', [input.source])
        const files = new Set([PERSONALITY, ...input.mind])
        const saved = await saveProfile(tx, c.get('device'), {
          name: source.name,
          mark: source.mark,
          model: source.model,
          effort: source.effort,
          helper_model: source.helper_model,
          check_model: source.check_model,
          fallbacks: source.fallbacks,
          auto_models: source.auto_models,
          mode: source.mode,
          group_description: source.group_description,
          mind: Object.fromEntries(Object.entries(source.mind).filter(([k]) => files.has(k))),
        })
        await tx.all('update rinks set workspace=$2,shared_from=$3 where id=$1', [
          saved.rink.id,
          workspace,
          source.id,
        ])
        await shareKnowledge(tx, s, source, saved.rink.id, input)
        return { rink: saved.rink.id, chat: saved.chat }
      }),
    )
  })
  // Share more of the private original with its Workspace copy, or stop sharing memories.
  app.post('/api/workspaces/:id/rinks/:rink', async (c) => {
    const input = z
      .strictObject({ chats: z.array(text).default([]), memories: z.array(text).optional() })
      .parse(await c.req.json())
    const workspace = c.req.param('id')
    const s = await scope(c, db)
    requireWorkspace(s, workspace, 'owner')
    if (requireRink(s, c.req.param('rink'), 'owner') !== workspace) throw hidden()
    await db.tx(async (tx) => {
      const copy = await tx.one<{ shared_from: string | null }>(
        'select shared_from from rinks where id=$1',
        [c.req.param('rink')],
      )
      if (!copy.shared_from) throw new Problem('This Rink was not shared from another Rink.')
      requireRink(s, copy.shared_from, 'owner')
      const source = await tx.one<Rink>('select * from rinks where id=$1', [copy.shared_from])
      await shareKnowledge(tx, s, source, c.req.param('rink'), input)
    })
    return c.json({ ok: true })
  })
}
