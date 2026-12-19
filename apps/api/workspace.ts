import { z } from 'zod'
import { effectOutcome } from '../../packages/db/effects.ts'
import type { App } from './models.ts'
import { type DB, type Tx, id, Problem } from '../../packages/db/index.ts'
import { newChat, createChat, profile, saveProfile, snapshot } from '../../packages/db/workspace.ts'
import { admit, redirect } from '../../packages/agent/work.ts'
import { answerDecision } from '../../packages/agent/decisions.ts'
import type { Chat, Memory, Message } from '../../packages/contracts/index.ts'
import { carry, copyOf } from '../../packages/db/branch.ts'
import { ref } from '../../packages/tools/cards.ts'
import { fire, saveRule, signalEvent } from '../../packages/routines/index.ts'
import {
  requireChat,
  requireMessage,
  requireRink,
  requireRun,
  requireWorkspace,
  sameWorkspace,
  scope,
  visibleState,
} from './people.ts'

const text = z.string().min(1)
const hint = {
  at: z.number().int().nonnegative().optional(),
  label: text.optional(),
  note: text.optional(),
  icon: z.enum(['file', 'quote', 'link', 'place', 'image', 'code', 'calendar']).optional(),
}
const zone = text
  .refine((timeZone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone })
      return true
    } catch {
      return false
    }
  }, 'Invalid time zone.')
  .optional()
const message = z.object({
  zone,
  chat: text,
  body: z.string(),
  id: text,
  model: text.optional(),
  effort: text.optional(),
  computer: text.optional(),
  targets: z.array(text).optional(),
  reply: text.optional(),
  choice: z
    .object({ part: z.number().int().nonnegative(), option: z.number().int().nonnegative() })
    .optional(),
  parts: z
    .array(
      z.union([
        ref.extend({ type: z.literal('file'), ...hint }),
        z.object({
          type: z.literal('mention'),
          rink: text,
          at: z.number().int().nonnegative(),
          label: text,
        }),
        z.object({ type: z.literal('quote'), message: text, text: text, ...hint }),
      ]),
    )
    .optional(),
})
const rule = z.object({
  id: text.optional(),
  title: text,
  chat: text,
  rink: text,
  instruction: text,
  trigger: text,
  zone: text,
  enabled: z.boolean(),
  version: z.int().optional(),
  starts_at: text.nullish(),
  ends_at: text.nullish(),
  computer: text.nullish(),
  model: text.nullish(),
  effort: text.nullish(),
})
type Acted = Message & { reactions: Reaction[]; deleted: string | null }
type Reaction = { by: string; emoji: string }
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' })
const emoji = text.refine(
  (v) => [...graphemes.segment(v)].length === 1 && /\p{Extended_Pictographic}/u.test(v),
  'Choose one emoji.',
)

/** Copies of messages in a new branch or thread keep their reactions and deletions. */
async function carryActions(tx: Tx, to: Chat) {
  if (!to.origin) return
  const origin = await tx.one<Message>('select chat from messages where id=$1', [to.origin])
  const marked = await tx.all<Pick<Acted, 'id' | 'reactions' | 'deleted'>>(
    `select id,reactions,deleted from messages
      where chat=$1 and (deleted is not null or reactions <> '[]'::jsonb)`,
    [origin.chat],
  )
  for (const m of marked)
    await tx.all(
      `update messages set reactions=$3, deleted=$4, body=case when $4::timestamptz is null then body else '' end,
         parts=case when $4::timestamptz is null then parts else '[]'::jsonb end
        where id=$1 and chat=$2`,
      [copyOf(to.id, m.id), to.id, JSON.stringify(m.reactions), m.deleted],
    )
}

export function workspaceRoutes(app: App, db: DB) {
  app.get('/api/state', async (c) =>
    c.json(await visibleState(db, await snapshot(db, c.get('device')), await scope(c, db))),
  )
  app.post('/api/rinks', async (c) => {
    const { workspace, ...input } = profile
      .extend({ model: text, workspace: text.optional() })
      .parse(await c.req.json())
    const s = await scope(c, db)
    const place = workspace ?? s.personal
    requireWorkspace(s, place, 'owner')
    if (input.shares?.length || input.contacts?.length)
      throw new Problem('Create the Rink first, then choose who it shares with.')
    return c.json(
      await db.tx(async (tx) => {
        const saved = await saveProfile(tx, c.get('device'), input)
        await tx.all('update rinks set workspace=$2 where id=$1', [saved.rink.id, place])
        return { ...saved, rink: { ...saved.rink, workspace: place } }
      }),
    )
  })
  app.patch('/api/rinks/:id', async (c) => {
    const { revision, ...input } = profile
      .extend({ revision: z.number() })
      .parse(await c.req.json())
    const s = await scope(c, db)
    requireRink(s, c.req.param('id'), 'owner')
    // Peers and shared memory never cross a Workspace boundary.
    for (const list of [input.shares, input.contacts])
      if (list?.length) sameWorkspace(s, [c.req.param('id'), ...list])
    return c.json(
      await db.tx(async (tx) => {
        const r = await tx.one('select revision from rinks where id=$1 for update', [
          c.req.param('id'),
        ])
        if (r.revision !== revision)
          throw new Problem(
            'Another device changed this Rink. Reopen its settings before saving.',
            409,
          )
        return saveProfile(tx, c.get('device'), input, c.req.param('id'))
      }),
    )
  })
  app.get('/api/rinks/:id/history', async (c) => {
    requireRink(await scope(c, db), c.req.param('id'))
    return c.json(
      await db.all('select * from config_history where rink=$1 order by revision desc', [
        c.req.param('id'),
      ]),
    )
  })
  app.post('/api/chats', async (c) => {
    const input = newChat.parse(await c.req.json())
    const s = await scope(c, db)
    sameWorkspace(s, input.members)
    if (input.origin) await requireMessage(db, s, input.origin)
    return c.json(
      await db.tx(async (tx) => {
        const chat = await createChat(tx, input)
        await carryActions(tx, chat)
        return chat
      }),
    )
  })
  app.patch('/api/chats/:id', async (c) => {
    const { title } = z.object({ title: text }).parse(await c.req.json())
    requireChat(await scope(c, db), c.req.param('id'))
    await db.tx(async (tx) => {
      const key = c.req.param('id')
      await tx.one('update chats set title=$2,automatic_title=false where id=$1 returning id', [
        key,
        title,
      ])
      tx.emit('chat.updated', { chat: key })
    })
    return c.json({ ok: true })
  })
  app.post('/api/messages', async (c) => {
    const s = message.parse(await c.req.json())
    const who = await scope(c, db)
    requireChat(who, s.chat)
    if (s.reply) await requireMessage(db, who, s.reply)
    for (const p of s.parts ?? []) if (p.type === 'quote') await requireMessage(db, who, p.message)
    return c.json(
      {
        runs: await db.tx(async (tx) => {
          const runs = await admit(tx, s)
          // The person who wrote it, so people sharing a Workspace can tell requests apart.
          await tx.all(
            "update messages set author=$2 where id=$1 and role='user' and author is null",
            [s.id, who.person],
          )
          return runs
        }),
      },
      202,
    )
  })
  app.post('/api/messages/:id/revise', async (c) => {
    const input = z
      .object({ body: z.string().optional(), target: text.optional(), zone })
      .parse(await c.req.json())
    const who = await scope(c, db)
    await requireMessage(db, who, c.req.param('id'))
    return c.json(
      await db.tx(async (tx) => {
        const original = await tx.one<Message>(
          "select * from messages where id=$1 and role='user'",
          [c.req.param('id')],
        )
        const source = await tx.one<Chat>('select * from chats where id=$1', [original.chat])
        const chat = await createChat(
          tx,
          {
            members: source.members,
            kind: source.kind === 'main' ? 'chat' : source.kind,
            origin: original.id,
            title: source.title + ' · ' + (input.body === undefined ? 'Retry' : 'Edit'),
          },
          true,
        )
        await carryActions(tx, chat)
        // A parallel conversation stays outside the branch. Remap only copied sources.
        const quoted = original.parts.flatMap((p) => (p.type === 'quote' ? [p.message] : []))
        const local = quoted.length
          ? await tx.all<{ id: string }>('select id from messages where chat=$1 and id=any($2)', [
              source.id,
              quoted,
            ])
          : []
        const [parts] = await carry(
          tx,
          source,
          chat,
          [original.parts],
          new Set(local.map((m) => m.id)),
        )
        const initial = await tx.all<{
          rink: string
          model: string | null
          effort: string | null
          computer: string | null
          zone: string | null
          automatic: boolean
        }>(
          `select rink,model,effort,payload->>'computer' computer,payload->>'ownerZone' zone,payload ? 'routing' or exists
             (select from events where run=r.id and kind='group.routed') as automatic
           from runs r where origin=$1 and parent is null order by seq`,
          [original.id],
        )
        const selected = input.target ? initial.find((r) => r.rink === input.target) : initial[0]
        // Editing a Group request can change the right responder. A targeted
        // regeneration still belongs to the Rink the person selected.
        const targets = input.target
          ? [input.target]
          : initial[0]?.automatic
            ? []
            : initial.map((r) => r.rink)
        await admit(tx, {
          id: id(),
          chat: chat.id,
          body: input.body ?? original.body,
          model: selected?.model ?? undefined,
          effort: selected?.effort ?? undefined,
          computer: selected?.computer ?? undefined,
          zone: input.zone ?? selected?.zone ?? undefined,
          choice: input.body === undefined ? (original.choice ?? undefined) : undefined,
          reply: original.reply ? copyOf(chat.id, original.reply) : undefined,
          parts,
          targets,
        })
        await tx.all(
          "update messages set author=$2 where chat=$1 and role='user' and author is null",
          [chat.id, who.person],
        )
        return { chat: chat.id }
      }),
    )
  })
  app.patch('/api/messages/:id', async (c) => {
    const input = z
      .object({
        pinned: z.boolean().optional(),
        bookmarked: z.boolean().optional(),
        reaction: z.strictObject({ emoji, on: z.boolean() }).optional(),
      })
      .strict()
      .parse(await c.req.json())
    await requireMessage(db, await scope(c, db), c.req.param('id'))
    await db.tx(async (tx) => {
      const key = c.req.param('id')
      const row = await tx.one<Acted>(
        'select chat,reactions,deleted from messages where id=$1 for update',
        [key],
      )
      if (row.deleted) throw new Problem('This message was deleted.', 409)
      let reactions = row.reactions
      if (input.reaction) {
        const { emoji: glyph, on } = input.reaction
        // Each person reacts with an emoji at most once. A repeat changes nothing.
        reactions = reactions.filter((r) => !(r.by === 'owner' && r.emoji === glyph))
        if (on) reactions = [...reactions, { by: 'owner', emoji: glyph }]
      }
      await tx.all(
        'update messages set pinned=coalesce($2,pinned),bookmarked=coalesce($3,bookmarked),reactions=$4 where id=$1',
        [key, input.pinned, input.bookmarked, JSON.stringify(reactions)],
      )
      tx.emit('message.updated', { chat: row.chat }, { message: key })
    })
    return c.json({ ok: true })
  })
  app.delete('/api/messages/:id', async (c) => {
    const who = await scope(c, db)
    const m = await requireMessage(db, who, c.req.param('id'))
    // In a shared Workspace, people delete their own requests. Owners can delete anything.
    if (m.author !== who.person) {
      const chat = await db.one<Chat>('select members from chats where id=$1', [m.chat])
      requireWorkspace(who, requireRink(who, chat.members[0]), 'owner')
    }
    await db.tx(async (tx) => {
      const key = c.req.param('id')
      // Clear the content and keep a tombstone. Replies, threads, runs and
      // branch copies still point at it. Copies made earlier keep their text.
      const m = await tx.one<Acted>(
        `update messages set body='',parts='[]'::jsonb,reactions='[]'::jsonb,pinned=false,bookmarked=false,
           deleted=coalesce(deleted,clock_timestamp()) where id=$1 returning chat`,
        [key],
      )
      tx.emit('message.updated', { chat: m.chat }, { message: key, deleted: true })
    })
    return c.json({ ok: true })
  })
  app.post('/api/messages/:id/follow-up', async (c) => {
    const input = z
      .strictObject({
        at: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, 'Choose a date and time.'),
        zone: text,
        note: z.string().optional(),
        rink: text.optional(),
      })
      .parse(await c.req.json())
    const who = await scope(c, db)
    await requireMessage(db, who, c.req.param('id'))
    if (input.rink) requireRink(who, input.rink)
    return c.json(
      await db.tx(async (tx) => {
        const m = await tx.one<Acted>('select * from messages where id=$1', [c.req.param('id')])
        if (m.deleted) throw new Problem('This message was deleted.', 409)
        const chat = await tx.one<Chat>('select * from chats where id=$1', [m.chat])
        const rink =
          input.rink ?? (m.rink && chat.members.includes(m.rink) ? m.rink : chat.members[0])
        const speaker =
          m.role === 'user'
            ? 'the owner'
            : m.rink === rink
              ? 'you'
              : ((await tx.first<{ name: string }>('select name from rinks where id=$1', [m.rink]))
                  ?.name ?? 'another Rink')
        const note = input.note?.trim()
        const quoted = m.body.trim() || '(This message has attachments only.)'
        const saved = await saveRule(tx, {
          title: 'Follow up · ' + (quoted.split('\n')[0] ?? ''),
          chat: chat.id,
          rink,
          zone: input.zone,
          trigger: 'once:' + input.at,
          enabled: true,
          instruction: [
            'Follow up on the message quoted below from this conversation.',
            note && 'Owner’s note: ' + note,
            `Quoted message (sent by ${speaker} at ${new Date(m.created).toISOString()}):`,
            quoted,
          ]
            .filter(Boolean)
            .join('\n\n'),
        })
        if (!saved.next_at || saved.next_at <= new Date())
          throw new Problem('Choose a time in the future.')
        await tx.all('update routines set source=$2 where id=$1', [saved.id, m.id])
        return { id: saved.id, next_at: saved.next_at }
      }),
    )
  })
  app.post('/api/runs/:id/steer', async (c) => {
    const { revision, body, ...change } = message
      .pick({ id: true, chat: true, body: true, parts: true })
      .extend({ revision: z.int().positive() })
      .strict()
      .parse(await c.req.json())
    const who = await scope(c, db)
    await requireRun(db, who, c.req.param('id'))
    requireChat(who, change.chat)
    await db.tx((tx) =>
      redirect(tx, c.req.param('id'), 'steer', { revision, instruction: body, message: change }),
    )
    return c.json({ ok: true }, 202)
  })
  app.post('/api/runs/:id', async (c) => {
    const { action, instruction, revision } = z
      .object({
        action: z.enum(['stop', 'pause', 'resume', 'steer', 'retry']),
        instruction: text.optional(),
        revision: z.int().positive().optional(),
      })
      .parse(await c.req.json())
    await requireRun(db, await scope(c, db), c.req.param('id'))
    await db.tx((tx) => redirect(tx, c.req.param('id'), action, { instruction, revision }))
    return c.json({ ok: true })
  })
  app.get('/api/runs/:id', async (c) => {
    await requireRun(db, await scope(c, db), c.req.param('id'))
    const key = [c.req.param('id')]
    return c.json({
      run: await db.one(
        "select id,kind,chat,rink,state,revision,progress,created,updated,error,result,payload ? 'routing' routing,payload->>'computer' computer from runs where id=$1",
        key,
      ),
      reviews: await db.all(
        'select * from reviews where source=$1 or reviewer=$1 order by created',
        key,
      ),
      events: await db.all('select * from events where run=$1 order by seq', key),
      context: await db.all('select * from contexts where run=$1 order by created', key),
      transcript: await db.all('select * from transcript where run=$1 order by seq', key),
      changes: await db.all('select * from revisions where run=$1 order by revision', key),
      effects: await db.all(
        `select e.run,e.revision,e.call,e.tool,e.args,e.state,e.started,e.finished,
                ${effectOutcome} as outcome,
                case when e.receipt->'details' ? 'waiting' then d.answer
                else (select string_agg(p->>'text',E'\\n' order by n)
                   from jsonb_array_elements(e.receipt->'content') with ordinality parts(p,n)
                  where p->>'type'='text') end as output
           from effects e left join decisions d using(run,revision,call) join runs r on r.id=e.run where e.run=$1 order by e.started`,
        key,
      ),
    })
  })
  app.post('/api/decisions/:id', async (c) => {
    const input = z
      .union([z.object({ answer: text }), z.strictObject({ setupId: text })])
      .parse(await c.req.json())
    const d = await db.first<{ run: string }>('select run from decisions where id=$1', [
      c.req.param('id'),
    ])
    const who = await scope(c, db)
    await requireRun(db, who, d?.run ?? '')
    if ('setupId' in input && !who.instanceOwner)
      throw new Problem('Only the owner can complete setup.', 403)
    await db.tx((tx) =>
      'setupId' in input
        ? answerDecision(tx, c.req.param('id'), undefined, undefined, input.setupId)
        : answerDecision(tx, c.req.param('id'), input.answer),
    )
    return c.json({ ok: true })
  })
  app.post('/api/memories', async (c) => {
    const v = z
      .object({ rink: text, source: text.optional(), body: text, replaces: text.optional() })
      .parse(await c.req.json())
    const who = await scope(c, db)
    requireRink(who, v.rink)
    if (v.source) await requireMessage(db, who, v.source)
    const key = id()
    await db.tx(async (tx) => {
      let source = v.source
      let sharing: Pick<Memory, 'readers' | 'reader_revisions'> = {
        readers: [],
        reader_revisions: {},
      }
      if (v.replaces) {
        // An edit keeps the memory's source and the owner's sharing choice.
        const old = await tx.first<Pick<Memory, 'source' | 'readers' | 'reader_revisions'>>(
          'delete from memories where id=$1 and rink=$2 returning source,readers,reader_revisions',
          [v.replaces, v.rink],
        )
        if (!old)
          throw new Problem(
            'This memory was changed or forgotten. Review the current memories before saving again.',
            409,
          )
        source = old.source ?? undefined
        sharing = old
        tx.emit('memory.removed', {}, { memory: v.replaces })
      } else if (source)
        await tx.one(
          `select m.id from messages m join chats c on c.id=m.chat where m.id=$1 and $2=any(c.members) and not c.temporary`,
          [source, v.rink],
        )
      await tx.all(
        'insert into memories(id,rink,source,body,readers,reader_revisions) values($1,$2,$3,$4,$5,$6)',
        [key, v.rink, source, v.body, sharing.readers, sharing.reader_revisions],
      )
      tx.emit('memory.saved', {}, { rink: v.rink, memory: key })
    })
    return c.json({ id: key })
  })
  app.post('/api/memories/:id/sharing', async (c) => {
    const memory = c.req.param('id')
    const { rink, recipient, shared, revision } = z
      .strictObject({ rink: text, recipient: text, shared: z.boolean(), revision: text.nullable() })
      .parse(await c.req.json())
    if (recipient === rink) throw new Problem('Choose another Rink.')
    sameWorkspace(await scope(c, db), [rink, recipient])
    await db.tx(async (tx) => {
      // Change one recipient under the same row lock as Edit and Forget.
      const entry = await tx.first<{ readers: string[]; revision: string | null }>(
        `select readers, reader_revisions->>$3::text as revision
           from memories where id=$1 and rink=$2 for update`,
        [memory, rink, recipient],
      )
      if (!entry) throw new Problem('This memory changed or was forgotten. Check the list.', 409)
      // A retry that already has the desired result changes nothing.
      if (entry.readers.includes(recipient) === shared) return
      if (entry.revision !== revision)
        throw new Problem('Sharing changed for this Rink. Review its current access.', 409)
      if (shared) await tx.one('select id from rinks where id=$1', [recipient])
      const readers = shared
        ? [...entry.readers, recipient]
        : entry.readers.filter((id) => id !== recipient)
      await tx.all(
        `update memories set readers=$2,
           reader_revisions=reader_revisions || jsonb_build_object($3::text,$4::text)
         where id=$1`,
        [memory, readers, recipient, id()],
      )
      tx.emit('memory.sharing', {}, { rink, memory, recipient, shared })
    })
    return c.json({ ok: true })
  })
  app.delete('/api/memories/:id', async (c) => {
    const who = await scope(c, db)
    const memory = await db.first<{ rink: string }>('select rink from memories where id=$1', [
      c.req.param('id'),
    ])
    if (memory) requireRink(who, memory.rink)
    await db.tx(async (tx) => {
      await tx.all('delete from memories where id=$1', [c.req.param('id')])
      tx.emit('memory.removed', {}, { memory: c.req.param('id') })
    })
    return c.json({ ok: true })
  })
  app.post('/api/routines', async (c) => {
    const input = rule.parse(await c.req.json())
    const who = await scope(c, db)
    requireRink(who, input.rink)
    requireChat(who, input.chat)
    if (input.id) {
      const saved = await db.first<{ chat: string }>('select chat from routines where id=$1', [
        input.id,
      ])
      if (saved) requireChat(who, saved.chat)
    }
    return c.json(await db.tx((tx) => saveRule(tx, input)))
  })
  app.post('/api/routines/:id/fire', async (c) => {
    const { request, version } = z
      .object({ request: text, version: z.int().optional() })
      .parse(await c.req.json())
    const routine = await db.first<{ chat: string }>('select chat from routines where id=$1', [
      c.req.param('id'),
    ])
    requireChat(await scope(c, db), routine?.chat ?? '')
    const run = await db.tx((tx) =>
      fire(tx, c.req.param('id'), 'manual:' + request, undefined, undefined, version),
    )
    if (!run) throw new Problem('Enable this Routine to run it.', 409)
    return c.json({ run })
  })
  app.post('/api/triggers', async (c) => {
    const { name, request, context } = z
      .object({ name: text, request: text, context: z.string() })
      .parse(await c.req.json())
    return c.json({ runs: await db.tx((tx) => signalEvent(tx, name, request, context)) })
  })
  app.post('/api/notices/read', async (c) => {
    const v = z.object({ ids: z.array(text), seen: z.boolean() }).parse(await c.req.json())
    const chats = [...(await scope(c, db)).chats]
    await db.tx(async (tx) => {
      await tx.all('update notices set seen=$1 where id=any($2) and chat=any($3)', [
        v.seen,
        v.ids,
        chats,
      ])
      tx.emit('notices.read')
    })
    return c.json({ ok: true })
  })
}
