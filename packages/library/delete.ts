import { type DB, Problem } from '../db/index.ts'
import { type FileRef, unlinkObject } from './index.ts'

// Only explicitly deleted versions enter this queue. A concurrent backup
// can finish reading its snapshot. Writers take ROW EXCLUSIVE before store.
async function finishDelete(db: DB, file: string) {
  await db.tx(async (tx) => {
    await tx.all('lock table file_deletions in access exclusive mode')
    await tx.all('lock table versions in share mode')
    const unused = await tx.all<{ hash: string }>(
      `select hash from file_deletions d where file=$1
       and not exists (select from versions v where v.hash=d.hash)`,
      [file],
    )
    for (const { hash } of unused) await unlinkObject(hash)
    await tx.all('delete from file_deletions where file=$1', [file])
  })
}

export async function finishDeletions(db: DB) {
  for (const { file } of await db.all<{ file: string }>('select distinct file from file_deletions'))
    await finishDelete(db, file).catch(() =>
      console.error('Library deletion incomplete. Check storage access and restart Rinkie.'),
    )
}

/** Paired owner only. The name and last version are the ones reviewed together. */
export async function deleteFile(db: DB, { file, version, name }: FileRef & { name: string }) {
  await db.tx(async (tx) => {
    // Take the queue's INSERT lock before the file lock. Otherwise a backup
    // can leave cleanup waiting for a multi-file branch that needs this file.
    await tx.all('lock table file_deletions in row exclusive mode')
    const row = await tx.first<{ chat: string; name: string; private: boolean }>(
      `select f.chat,f.name,c.kind<>'group' and c.members=array[f.rink] as private
       from files f join chats c on c.id=f.chat where f.id=$1 for update of f for share of c`,
      [file],
    )
    if (!row) {
      if (await tx.first('select from file_deletions where file=$1', [file])) return
      throw new Problem('File not found', 404)
    }
    if (!row.private) throw new Problem('Only private Library files can be deleted here.', 403)
    // Read after taking the file lock so we see edits that finished while we waited.
    const { latest } = await tx.one('select max(version) latest from versions where file=$1', [
      file,
    ])
    if (latest !== version || row.name !== name)
      throw new Problem(
        'This file changed. Review its name and latest version before deleting.',
        409,
      )

    await tx.all(
      'insert into file_deletions(file,hash) select distinct file,hash from versions where file=$1',
      [file],
    )
    await tx.all(
      `insert into deleted_uploads select sha256(uuid_send(upload_id))
        from versions where file=$1 and upload_id is not null`,
      [file],
    )
    await tx.all('delete from versions where file=$1', [file])
    await tx.all('delete from files where id=$1', [file])
    tx.emit('file.deleted', { chat: row.chat }, { file })
  })
  try {
    await finishDelete(db, file)
  } catch {
    throw new Problem(
      'Removed from the Library. Check storage access, then retry cleanup or restart Rinkie.',
      503,
    )
  }
}
