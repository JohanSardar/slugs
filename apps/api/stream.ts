import { streamSSE } from 'hono/streaming'
import type { Context } from 'hono'
import { listen, type DB } from '../../packages/db/index.ts'
import { streamColumns } from '../../packages/db/workspace.ts'
import { authenticate } from '../../packages/access/index.ts'
import { EventEmitter } from 'node:events'
import { relayNotification } from '../../packages/computers/relay.ts'
import { scopeFor } from './people.ts'

export function feed(db: DB) {
  const hub = new EventEmitter()
  hub.setMaxListeners(0)
  const close = listen((value) => {
    if (value.startsWith('screen:')) return relayNotification(value)
    hub.emit('change', value)
  })
  return {
    close,
    open(c: Context, token: string) {
      const start = c.req.header('Last-Event-ID') ?? c.req.query('after') ?? '0'
      if (!/^\d+$/.test(start)) return c.json({ error: 'Invalid event cursor' }, 400)
      c.header('X-Accel-Buffering', 'no')
      return streamSSE(c, async (stream) => {
        let cursor = start,
          pumping = false,
          dirty = false,
          initial = true
        const pending = new Set<string>()
        let finish: () => void
        const ended = new Promise<void>((resolve) => {
          finish = resolve
        })
        const wake = (v: string) => {
          if (v.startsWith('stream:')) pending.add(v.slice(7))
          else dirty = true
          if (!pumping) void pump()
        }
        async function pump() {
          pumping = true
          try {
            while (!stream.aborted && (dirty || pending.size)) {
              // Take a batch before checking access. Notifications received during
              // a scope lookup must go through a fresh authorization check.
              const readEvents = dirty
              dirty = false
              const ids = new Set(pending)
              pending.clear()
              // Each person hears only about conversations in their Workspaces.
              const device = await authenticate(db, token)
              if (initial) await stream.writeSSE({ event: 'session', data: device })
              const chats = [...(await scopeFor(db, device)).chats]
              if (readEvents) {
                const changes = await db.all(
                  `select seq,kind,chat,run,data,created,v from events e where seq>$1
                     and (chat=any($2) or (chat is null and (run is null
                       or exists(select from runs r where r.id=e.run and r.chat=any($2)))))
                   order by seq limit 256`,
                  [cursor, chats],
                )
                for (const row of changes) {
                  // These events change only the stream columns. Replay the
                  // current row even if a transient notification was missed.
                  if (
                    row.run &&
                    (row.kind === 'model.firstText' ||
                      (row.kind === 'model.started' && row.data.phase !== 'compaction'))
                  )
                    ids.add(row.run)
                  await stream.writeSSE({ id: row.seq, event: 'change', data: JSON.stringify(row) })
                  cursor = row.seq
                }
                if (changes.length === 256) dirty = true
              }
              // Close the gap between the HTTP snapshot and SSE subscription.
              if (initial || ids.size) {
                const partial = await db.all(
                  `select id,revision,partial,${streamColumns}
                   from runs r where ($1::text[] is null or id=any($1)) and state='running' and chat=any($2)`,
                  [initial ? null : [...ids], chats],
                )
                initial = false
                if (partial.length)
                  await stream.writeSSE({ event: 'stream', data: JSON.stringify(partial) })
              }
            }
          } catch {
            finish()
          } finally {
            pumping = false
          }
        }
        hub.on('change', wake)
        stream.onAbort(() => finish())
        const keepalive = setInterval(() => {
          wake('change')
          void stream.write(': keepalive\n\n').catch(() => finish())
        }, 15000)
        wake('change')
        try {
          await ended
        } finally {
          hub.off('change', wake)
          clearInterval(keepalive)
        }
      })
    },
  }
}
