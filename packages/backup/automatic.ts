import { setTimeout as wait } from 'node:timers/promises'
import { nextCron } from '../routines/cron.ts'
import { digest, home } from '../db/index.ts'
import { BackupError, check, outside, recoveryKey } from './index.ts'
import { inspect } from './snapshot.ts'
import { type Config, type destination } from './storage.ts'

type Store = ReturnType<typeof destination>

// Names alone never authorize deletion. Verify the key, the encrypted scheduled
// identity, and the stored version. A manually created archive cannot qualify.
async function retain(store: Store, key: string, prefix: string, current: string, keep: number) {
  const names = (await store.list()).filter(
    (n) => n.startsWith(prefix) && n.endsWith('.rkb') && n <= current,
  )
  check(
    names.includes(current),
    'The new archive was missing from the listing. No retention applied.',
  )
  if (names.length <= keep) return
  let verified = 0
  for (const name of names.reverse()) {
    await store.read(name, async (path, remove) => {
      const report = await inspect(path, key)
      if (!('automatic' in report) || report.automatic !== name) {
        check(name !== current, 'The new archive changed. No retention applied.')
        return
      }
      if (++verified <= keep) return
      await remove()
      console.log('Removed under configured retention', name)
    })
  }
}

type Schedule = NonNullable<Config['schedule']>

// The next future occurrence, as the scheduler computes it.
export function nextDue({ cron, timeZone, series }: Schedule) {
  try {
    if (!cron.startsWith('@') && cron.trim().split(/\s+/).length < 5) throw Error()
    const due = nextCron({ trigger: cron, zone: timeZone, id: series }, new Date())
    if (!due) throw Error()
    return due
  } catch {
    throw new BackupError('Set a valid cron expression and time zone for automatic backups.')
  }
}

export async function automatic(config: Config, store: Store, signal: AbortSignal) {
  const schedule = config.schedule
  check(
    schedule,
    'Set schedule.series, schedule.cron and schedule.timeZone to enable automatic backups.',
  )
  outside(home, config.keyFile, ...(config.directory ? [config.directory] : []))
  recoveryKey(config.keyFile)
  const { series, keepLast } = schedule
  const prefix = 'rinkie-' + digest(series) + '-'
  const next = () => nextDue(schedule)
  while (!signal.aborted) {
    const due = next()
    console.log('Next encrypted backup', due.toISOString())
    // Node timers have a signed 32-bit millisecond limit, schedules do not.
    while (Date.now() < due.getTime() && !signal.aborted)
      await wait(Math.min(2 ** 31 - 1, due.getTime() - Date.now()), undefined, { signal }).catch(
        (error) => {
          if (!signal.aborted) throw error
        },
      )
    if (signal.aborted) return
    const name = prefix + due.toISOString().replaceAll(':', '-') + '.rkb'
    let published = false
    try {
      await store.create(name, true, undefined, true)
      published = true
      console.log('Created and verified', name)
      if (keepLast !== undefined) await retain(store, config.keyFile, prefix, name, keepLast)
    } catch (error) {
      if (signal.aborted) return
      console.error(
        published ? 'Retention interrupted.' : 'Automatic backup failed.',
        error instanceof BackupError
          ? error.message
          : 'Check storage, permissions and database access.',
      )
    }
  }
}
