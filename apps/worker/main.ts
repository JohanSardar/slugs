import { cleanupSessionResources } from '@earendil-works/pi-ai'
import { database, home, listen, migrate } from '../../packages/db/index.ts'
import { openModels } from '../../packages/models/index.ts'
import { claim, leaseMs, leaseSql } from '../../packages/agent/work.ts'
import { execute } from '../../packages/agent/loop.ts'
import { sleepIdleComputers } from '../../packages/computers/service.ts'
import { closeRelays, relayNotification } from '../../packages/computers/relay.ts'
import { tick } from '../../packages/routines/index.ts'

process.umask(0o077)
const db = database()
await migrate(db)
const access = await openModels(home)
const work = new Map<
  string,
  { controller: AbortController; done: Promise<void>; generation: number }
>()
let closing = false,
  scanning = false,
  again = false
function recover(reason: unknown) {
  console.error('Worker database unavailable. Will reconnect.', (reason as Error).name)
}
async function scan() {
  if (closing) return
  if (scanning) {
    again = true
    return
  }
  scanning = true
  try {
    do {
      again = false
      if (work.size) {
        const active = await db.all(
          "select id,generation from runs where state='running' and id=any($1)",
          [[...work.keys()]],
        )
        for (const [key, task] of work)
          if (!active.some((r) => r.id === key && r.generation === task.generation))
            task.controller.abort()
      }
      while (!closing) {
        const j = await claim(db)
        if (!j) break
        const controller = new AbortController()
        const key = j.id
        const done = execute(db, access, j, controller.signal)
          .catch(recover)
          .finally(() => {
            if (work.get(key)?.controller === controller) work.delete(key)
            void scan()
          })
        work.set(key, { controller, done, generation: j.generation })
      }
    } while (again)
  } catch (e) {
    recover(e)
  } finally {
    scanning = false
  }
}
const release = listen((v) => {
  if (v === 'change') void scan()
  else relayNotification(v)
})
const renew = setInterval(async () => {
  for (const [key, w] of work) {
    try {
      if (
        !(await db.first(
          `update runs set lease=${leaseSql} where id=$1 and generation=$2 and state='running' and lease>clock_timestamp() returning id`,
          [key, w.generation],
        ))
      )
        w.controller.abort()
    } catch {
      w.controller.abort()
    }
  }
}, leaseMs / 3)
let firing = false
let power: Promise<void> | undefined
const clock = setInterval(async () => {
  void scan()
  power ??= sleepIdleComputers(db)
    .catch(recover)
    .finally(() => {
      power = undefined
    })
  if (!firing) {
    firing = true
    try {
      await tick(db)
    } catch (e) {
      recover(e)
    } finally {
      firing = false
    }
  }
}, 1000)
async function stop() {
  if (closing) return
  closing = true
  clearInterval(clock)
  clearInterval(renew)
  await release()
  const pending = [...work.entries()]
  for (const [, task] of pending) task.controller.abort()
  await Promise.allSettled(pending.map(([, t]) => t.done))
  for (const [key, w] of pending)
    await db.all("update runs set lease=now() where id=$1 and generation=$2 and state='running'", [
      key,
      w.generation,
    ])
  closeRelays()
  cleanupSessionResources()
  await power
  await db.close()
  if (process.connected) process.disconnect()
}
process.on('SIGTERM', stop).on('SIGINT', stop)
process.on('disconnect', stop)
void scan()
process.send?.('ready')
