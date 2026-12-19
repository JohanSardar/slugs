import { z } from 'zod'
import { estimateTextTokens } from '@earendil-works/pi-ai/utils/estimate'
import { id, Problem, type Query, type Tx } from '../db/index.ts'
import type { registry } from './effects.ts'
import type { Job } from './work.ts'

const memoryIds = z.array(z.string().min(1)).min(1)
type Row = { id: string; body: string; readers: string[]; reader_revisions: Record<string, string> }

// Everything this Rink may read now: its own memories and those another Rink shares
// with it, whole or one by one. Checked live on every read, so a revocation or a
// forget takes effect on the next turn. after is a cursor from page.
async function rows(db: Query, rink: string, query: string, after?: string) {
  if (after && !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?[+-]\d\d(:\d\d)?\|[^|]+$/.test(after))
    throw new Problem('Pass after exactly as the next value find returned.')
  const [at, key] = after ? after.split('|') : []
  return db.all<{
    id: string
    body: string
    saved: string
    source: string | null
    owner: string | null
    at: string
  }>(
    `select m.id,m.body,to_char(m.created,'YYYY-MM-DD') saved,
       case when m.rink=$1 then m.source end source, case when m.rink<>$1 then r.name end owner,
       m.created::text at
     from memories m join rinks r on r.id=m.rink
     where (m.rink=$1 or $1=any(r.shares) or $1=any(m.readers)) and strpos(lower(m.body),$2)>0
       and ($3::timestamptz is null or (m.created,m.id)>($3::timestamptz,$4::text))
     order by m.created,m.id`,
    [rink, query.toLowerCase(), at ?? null, key ?? null],
  )
}
const shape = ({ owner, source, at: _at, ...m }: Awaited<ReturnType<typeof rows>>[number]) =>
  owner ? { ...m, sharedBy: owner } : { ...m, source: source ?? undefined }
export const readable = async (db: Query, rink: string) => (await rows(db, rink, '')).map(shape)

// As many memories as fit in room (estimated tokens), in saved order. next resumes
// after the last one, even if memories before it were forgotten in between.
export async function page(db: Query, rink: string, query: string, room: number, after?: string) {
  const found = await rows(db, rink, query, after)
  const memories = []
  let size = 1
  for (const row of found) {
    const m = shape(row)
    size += estimateTextTokens(JSON.stringify(m)) + 1
    if (size > room) break
    memories.push(m)
  }
  const last = found[memories.length - 1]
  const more = found.length - memories.length
  return { memories, more, next: more ? (last ? last.at + '|' + last.id : after) : undefined }
}

// Lock the named memories so a concurrent change or removal cannot interleave, then confirm each is still this Rink's own.
async function own(tx: Tx, j: Job, ids: string[]) {
  const unique = [...new Set(ids)]
  const rows = await tx.all<Row & { rink: string }>(
    'select id,rink,body,readers,reader_revisions from memories where id=any($1) order by id for update',
    [unique],
  )
  for (const key of unique) {
    const row = rows.find((r) => r.id === key)
    if (!row) throw new Problem('Memory ' + key + ' no longer exists. Look it up again with find.')
    if (row.rink !== j.rink)
      throw new Problem(
        'Memory ' +
          key +
          ' belongs to another Rink. Only that Rink can change it. Save your own memory if the owner corrected it, and tell the owner which Rink still holds the old one.',
      )
  }
  return rows
}
async function remove(tx: Tx, j: Job, rows: { id: string }[]) {
  await tx.all('delete from memories where id=any($1) and rink=$2', [rows.map((r) => r.id), j.rink])
  for (const r of rows) tx.emit('memory.removed', j, { rink: j.rink, memory: r.id })
}

// A correction keeps the owner's sharing choice. Merging memories the owner
// shared differently would widen or narrow that choice, so it is refused.
async function sharing(tx: Tx, replaced: Row[]) {
  const sets = new Set(replaced.map((r) => JSON.stringify([...r.readers].sort())))
  if (sets.size > 1) {
    const names = new Map(
      (
        await tx.all<{ id: string; name: string }>('select id,name from rinks where id=any($1)', [
          replaced.flatMap((r) => r.readers),
        ])
      ).map((r) => [r.id, r.name]),
    )
    throw new Problem(
      'The owner shared these memories differently: ' +
        replaced
          .map(
            (r) =>
              r.id +
              ' with ' +
              (r.readers.map((x) => names.get(x) ?? x).join(', ') || 'no other Rink'),
          )
          .join('; ') +
        '. Nothing was saved. Correct each one separately, or ask the owner how to share the combined memory.',
    )
  }
  return {
    readers: replaced[0]?.readers ?? [],
    reader_revisions: Object.assign({}, ...replaced.map((r) => r.reader_revisions)),
  }
}

export function registerMemory(add: ReturnType<typeof registry>['add'], j: Job) {
  add(
    'remember',
    'Save a durable fact or preference to your private memory. If it corrects or narrows saved memories, pass their IDs in replaces; your memories are listed in the workspace or by find (where memory). Memories other Rinks share with you stay theirs and update with them, so do not copy them into yours. Do not save again what the owner asked you to forget.',
    z.object({
      body: z.string().min(1),
      source: z
        .string()
        .min(1)
        .optional()
        .describe(
          'Usually omit: the message you are answering is cited automatically. To cite another message, pass its exact ID from find.',
        ),
      replaces: z
        .array(z.string().min(1))
        .optional()
        .describe(
          'Exact IDs of your own memories this one supersedes. They are removed in the same step and their sharing carries over. Keep any facts from them that still hold in body.',
        ),
    }),
    async (tx, v) => {
      const source = v.source ?? j.origin ?? null
      if (source) {
        const found = await tx.first(
          `select m.id from messages m join chats c on c.id=m.chat where m.id=$1 and not c.temporary
            and (c.id=$2 or (c.kind in ('main','chat') and $3=any(c.members)))`,
          [source, j.chat, j.rink],
        )
        if (!found)
          throw new Problem(
            'No message ' +
              JSON.stringify(source) +
              ' in your conversations. Pass an exact message ID from find, or omit source to cite the current message.',
          )
      }
      const replaced = v.replaces ? await own(tx, j, v.replaces) : []
      const shared = await sharing(tx, replaced)
      await remove(tx, j, replaced)
      const key = id()
      await tx.all(
        'insert into memories(id,rink,source,body,readers,reader_revisions) values($1,$2,$3,$4,$5,$6)',
        [key, j.rink, source, v.body, shared.readers, shared.reader_revisions],
      )
      tx.emit('memory.saved', j, { rink: j.rink, memory: key })
      const sharedWith = shared.readers.length
        ? (
            await tx.all<{ name: string }>(
              'select name from rinks where id=any($1) order by name',
              [shared.readers],
            )
          ).map((r) => r.name)
        : undefined
      return {
        value: {
          id: key,
          body: v.body,
          source,
          replaced: replaced.map(({ id, body }) => ({ id, body })),
          sharedWith,
        },
      }
    },
  )
  add(
    'forget',
    'Remove memories you saved, by exact ID from the workspace or find (where memory). This removes only the memory, never the conversation it came from. Memories shared by other Rinks stay theirs. If the fact is also written in USER.md or MEMORY.md, tell the owner it stays there until they edit it.',
    z.object({ memories: memoryIds }),
    async (tx, v) => {
      const forgotten = await own(tx, j, v.memories)
      await remove(tx, j, forgotten)
      return { value: { forgot: forgotten.map(({ id, body }) => ({ id, body })) } }
    },
  )
}
