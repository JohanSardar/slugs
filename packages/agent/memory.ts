import { z } from 'zod'
import { estimateTextTokens } from '@earendil-works/pi-ai/utils/estimate'
import { id, Problem, type Query, type Tx } from '../db/index.ts'
import type { registry } from './effects.ts'
import type { Job } from './work.ts'

const memoryIds = z.array(z.string().min(1)).min(1)
type Row = { id: string; body: string }

async function rows(db: Query, rink: string, query: string, after?: string) {
  if (after && !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?[+-]\d\d(:\d\d)?\|[^|]+$/.test(after))
    throw new Problem('Pass after exactly as the next value find returned.')
  const [at, key] = after ? after.split('|') : []
  return db.all<{
    id: string
    body: string
    saved: string
    source: string | null
    at: string
  }>(
    `select m.id,m.body,to_char(m.created,'YYYY-MM-DD') saved,
       m.source,
       m.created::text at
     from memories m
     where m.rink=$1 and strpos(lower(m.body),$2)>0
       and ($3::timestamptz is null or (m.created,m.id)>($3::timestamptz,$4::text))
     order by m.created,m.id`,
    [rink, query.toLowerCase(), at ?? null, key ?? null],
  )
}
const shape = ({ source, at: _at, ...m }: Awaited<ReturnType<typeof rows>>[number]) => ({
  ...m,
  source: source ?? undefined,
})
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
    'select id,rink,body from memories where id=any($1) order by id for update',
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

export function registerMemory(add: ReturnType<typeof registry>['add'], j: Job) {
  add(
    'remember',
    'Save a durable fact or preference to your private memory. If it corrects or narrows saved memories, pass their IDs in replaces; your memories are listed in the workspace or by find (where memory). Do not save again what the owner asked you to forget.',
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
          'Exact IDs of your own memories this one supersedes. They are removed in the same step. Keep any facts from them that still hold in body.',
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
      await remove(tx, j, replaced)
      const key = id()
      await tx.all('insert into memories(id,rink,source,body) values($1,$2,$3,$4)', [
        key,
        j.rink,
        source,
        v.body,
      ])
      tx.emit('memory.saved', j, { rink: j.rink, memory: key })
      return {
        value: {
          id: key,
          body: v.body,
          source,
          replaced: replaced.map(({ id, body }) => ({ id, body })),
        },
      }
    },
  )
  add(
    'forget',
    'Remove memories you saved, by exact ID from the workspace or find (where memory). This removes only the memory, never the conversation it came from. If the fact is also written in USER.md or MEMORY.md, tell the owner it stays there until they edit it.',
    z.object({ memories: memoryIds }),
    async (tx, v) => {
      const forgotten = await own(tx, j, v.memories)
      await remove(tx, j, forgotten)
      return { value: { forgot: forgotten.map(({ id, body }) => ({ id, body })) } }
    },
  )
}
