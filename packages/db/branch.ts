import { digest, type Tx } from './index.ts'
import { listFiles } from '../library/index.ts'
import { cardRefs, mapCardRefs } from '../contracts/cards.ts'
import type { Chat, Message, Part, Ref } from '../contracts/index.ts'

/** The copy of a message or file in a branch always has the same ID, so references follow it. */
export function copyOf(chat: string, key: string) {
  return digest(chat + '\n' + key).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, '$1-$2-$3-$4-$5')
}
const refs = (p: Part): Ref[] =>
  p.type === 'file' ? [p] : p.type === 'mention' || p.type === 'quote' ? [] : cardRefs(p)

/**
 * Points parts copied from `from` at their copies in `to`. A quote follows its message when that
 * message was copied. Library scope in group, isolated, temporary and thread chats is the files
 * saved there, so a file the Slugs could open in `from` is copied into `to` with its versions up to
 * the one referenced. Files `from` could not open stay as they were and remain unreadable.
 */
export async function carry(tx: Tx, from: Chat, to: Chat, lists: Part[][], copied: Set<string>) {
  const wanted = new Map<string, number>()
  for (const r of lists.flat().flatMap(refs))
    wanted.set(r.file, Math.max(wanted.get(r.file) ?? 0, r.version))
  const moved = new Set<string>()
  if (wanted.size && to.kind !== 'chat') {
    for (const slug of from.members)
      for (const f of await listFiles(tx, { slug, chat: from.id }))
        if (wanted.has(f.file)) moved.add(f.file)
    for (const file of moved) {
      // A lost race with Delete leaves the same unavailable reference as
      // a branch started after deletion. Never create a copy without versions.
      if (!(await tx.first('select from files where id=$1 for share', [file]))) {
        moved.delete(file)
        continue
      }
      const key = copyOf(to.id, file)
      await tx.all(
        `insert into files(id,slug,chat,name,folder,created) select $1,slug,$2,name,folder,created
        from files where id=$3 on conflict do nothing`,
        [key, to.id, file],
      )
      await tx.all(
        `insert into versions(file,version,hash,bytes,mime,run,revision,created)
        select $1,version,hash,bytes,mime,run,revision,created from versions where file=$2 and version<=$3
        on conflict do nothing`,
        [key, file, wanted.get(file)],
      )
      tx.emit('file', { chat: to.id }, { file: key, version: wanted.get(file) })
    }
  }
  const file = <T extends Ref>(r: T): T =>
    moved.has(r.file) ? { ...r, file: copyOf(to.id, r.file) } : r
  return lists.map((parts) =>
    parts.map((p): Part => {
      if (p.type === 'quote' && copied.has(p.message))
        return { ...p, message: copyOf(to.id, p.message) }
      if (p.type === 'file') return file(p)
      return p.type === 'quote' || p.type === 'mention' ? p : mapCardRefs(p, file)
    }),
  )
}

/**
 * Copies messages into `to` in order with their original times. Replies follow copied messages and
 * are otherwise dropped, except `link`, which keeps a thread's first row pointing at its source.
 */
export async function copyMessages(
  tx: Tx,
  from: Chat,
  to: Chat,
  rows: Message[],
  role?: 'event',
  link?: string,
) {
  const copied = new Set(rows.map((m) => m.id))
  const parts = await carry(
    tx,
    from,
    to,
    rows.map((m) => m.parts),
    copied,
  )
  const values = rows.map((m, i) => ({
    id: copyOf(to.id, m.id),
    slug: m.slug,
    role: role ?? m.role,
    body: m.body,
    parts: parts[i],
    choice: m.reply && copied.has(m.reply) ? m.choice : null,
    reply: m.reply && copied.has(m.reply) ? copyOf(to.id, m.reply) : m.id === link ? link : null,
    author_name: m.author_name,
    created: m.created,
    n: i,
  }))
  await tx.all(
    `insert into messages(id,chat,slug,role,body,parts,choice,reply,created,author_name)
    select x.id,$1,x.slug,x.role,x.body,x.parts,x.choice,x.reply,x.created,x.author_name
    from jsonb_to_recordset($2) as x(id text,slug text,role text,body text,parts jsonb,choice jsonb,reply text,created timestamptz,author_name text,n int)
    order by x.n`,
    [to.id, JSON.stringify(values)],
  )
}
