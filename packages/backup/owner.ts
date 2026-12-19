// Runs one backup action for the Instance's own RINKIE_BACKUP_CONFIG and
// reports through IPC. The API starts it, so work outlives any one request.
import { randomBytes } from 'node:crypto'
import { nextDue } from './automatic.ts'
import { check, recoveryKey } from './index.ts'
import { inspect } from './snapshot.ts'
import { configuration, destination, explain, isolate } from './storage.ts'

export type Destination =
  { kind: 'folder'; path: string } | { kind: 's3'; host: string; bucket: string; prefix?: string }
export type Archive = { name: string; modified?: string; size?: number }
export type Status =
  | { configured: false }
  | {
      configured: true
      problem?: string
      destination?: Destination
      key?: string
      schedule?: { next?: string; timeZone: string; keepLast?: number; problem?: string }
      archives?: { count: number; others: number; newest?: Archive; problem?: string }
    }
export type Report = Awaited<ReturnType<typeof inspect>>
export type Outcome =
  | { ok: true; status: Status }
  | { ok: true; name: string; report: Report }
  | { ok: false; error: string }

const stop = new AbortController()
const { signal } = stop
const abort = () => stop.abort()
// Like the CLI: a terminal interrupt reaches the whole process group.
process.once('disconnect', abort).once('SIGINT', abort).once('SIGTERM', abort)

// Manual names never start with a schedule's 'rinkie-<sha256 hex>-' prefix,
// and retention also requires the encrypted scheduled name to match.
const manualName = () =>
  'rinkie-manual-' +
  new Date().toISOString().replaceAll(':', '-') +
  '-' +
  randomBytes(4).toString('hex') +
  '.rkb'

// Connection failures carry a system code and no HTTP status.
const unreachable = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT'])
let remote = false
function reason(error: unknown) {
  const code = (error as { code?: unknown })?.code
  return remote && typeof code === 'string' && unreachable.has(code)
    ? 'Could not reach the S3 endpoint. Check its address and the network.'
    : explain(error)
}

const archives = (all: Archive[]) => all.filter((a) => a.name.endsWith('.rkb'))
const newest = (all: Archive[]) =>
  archives(all).reduce<Archive | undefined>(
    (a, b) => (!a || (b.modified ?? '') > (a.modified ?? '') ? b : a),
    undefined,
  )

async function run(action: string): Promise<Outcome> {
  const path = process.env.RINKIE_BACKUP_CONFIG
  if (!path) return action === 'status' ? { ok: true, status: { configured: false } } : fail()
  let config
  try {
    config = configuration(path)
  } catch (error) {
    if (action !== 'status') throw error
    return { ok: true, status: { configured: true, problem: explain(error) } }
  }
  if (config.s3) isolate()
  remote = !!config.s3
  const store = destination(config, signal)
  try {
    if (action === 'status') {
      const status: Extract<Status, { configured: true }> = {
        configured: true,
        destination: config.s3
          ? {
              kind: 's3',
              host: new URL(config.s3.endpoint).host,
              bucket: config.s3.bucket,
              prefix: config.s3.prefix,
            }
          : { kind: 'folder', path: config.directory! },
      }
      try {
        recoveryKey(config.keyFile)
      } catch (error) {
        status.key =
          (error as { code?: unknown })?.code === 'ENOENT'
            ? 'The recovery key file named in the backup configuration is missing.'
            : explain(error)
      }
      const schedule = config.schedule
      if (schedule) {
        const { timeZone, keepLast } = schedule
        try {
          status.schedule = { next: nextDue(schedule).toISOString(), timeZone, keepLast }
        } catch (error) {
          status.schedule = { timeZone, keepLast, problem: explain(error) }
        }
      }
      try {
        const all = await store.entries()
        const found = archives(all)
        status.archives = {
          count: found.length,
          others: all.length - found.length,
          newest: newest(all),
        }
      } catch (error) {
        status.archives = { count: 0, others: 0, problem: reason(error) }
      }
      return { ok: true, status }
    }
    if (action === 'backup') {
      const name = manualName()
      // Same path as `create NAME --live --config`: the staged archive is verified
      // before publication, and S3 uploads are read back and compared.
      return { ok: true, name, report: await store.create(name, true) }
    }
    check(action === 'verify', 'Unknown backup action.')
    const target = newest(await store.entries())
    check(target, 'There is no backup in the configured destination yet.')
    const report = await store.read(target.name, (file) =>
      inspect(file, config.keyFile, { action: 'verify' }, signal),
    )
    return { ok: true, name: target.name, report }
  } finally {
    store.close()
  }
}

function fail(): never {
  check(false, 'This Instance started without a backup configuration.')
}

let outcome: Outcome
try {
  outcome = await run(process.argv[2] ?? '')
} catch (error) {
  outcome = { ok: false, error: signal.aborted ? 'Backup interrupted.' : reason(error) }
}
if (process.connected) process.send?.(outcome, () => process.disconnect())
