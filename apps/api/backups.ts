import { fork, type ChildProcess } from 'node:child_process'
import { z } from 'zod'
import type { App } from './models.ts'
import { id, Problem } from '../../packages/db/index.ts'
import type { Outcome, Report, Status } from '../../packages/backup/owner.ts'

export type BackupJob = {
  id: string
  action: 'backup' | 'verify'
  started: string
  finished?: string
  name?: string
  report?: Report
  error?: string
}

// Each action runs in its own process with the operator's RINKIE_BACKUP_CONFIG.
// Nothing from the request selects a path, key, destination or archive.
const running = new Set<ChildProcess>()
function child(action: 'status' | 'backup' | 'verify') {
  return new Promise<Outcome>((resolve) => {
    let outcome: Outcome | undefined
    const worker = fork(new URL('../../packages/backup/owner.ts', import.meta.url), [action], {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    })
    running.add(worker)
    worker.once('message', (m) => (outcome = m as Outcome))
    worker.once('error', () => resolve({ ok: false, error: 'Could not start the backup process.' }))
    worker.once('exit', () => {
      running.delete(worker)
      resolve(outcome ?? { ok: false, error: 'The backup process stopped before finishing.' })
    })
  })
}
// The supervisor stops the database after the API exits. Cancel running actions first
// so they remove their staging while it is still reachable. The API exits after them.
const cancel = () => running.forEach((worker) => worker.connected && worker.disconnect())
process.once('SIGTERM', cancel).once('SIGINT', cancel).once('disconnect', cancel)

export function backupRoutes(app: App) {
  // Results since this API process started. Archives themselves stay in the destination.
  const jobs = new Map<string, BackupJob>()
  const waiting = new Map<string, Set<() => void>>()
  const list = () => [...jobs.values()].reverse()
  app.get('/api/backups', async (c) => {
    const outcome = await child('status')
    if (!outcome.ok) throw new Problem(outcome.error, 500)
    return c.json({ status: (outcome as { status: Status }).status, jobs: list() })
  })
  app.post('/api/backups', async (c) => {
    const { action } = z
      .strictObject({ action: z.enum(['backup', 'verify']) })
      .parse(await c.req.json())
    if (!process.env.RINKIE_BACKUP_CONFIG)
      throw new Problem('This Instance started without a backup configuration.', 409)
    const job: BackupJob = { id: id(), action, started: new Date().toISOString() }
    jobs.set(job.id, job)
    void child(action).then((outcome) => {
      job.finished = new Date().toISOString()
      if (outcome.ok && 'report' in outcome)
        Object.assign(job, { name: outcome.name, report: outcome.report })
      else job.error = outcome.ok ? 'Unexpected backup result.' : outcome.error
      for (const wake of waiting.get(job.id) ?? []) wake()
      waiting.delete(job.id)
    })
    return c.json(job)
  })
  // Resolves when the job finishes or the client goes away. Work continues either way.
  app.get('/api/backups/:id', async (c) => {
    const job = jobs.get(c.req.param('id'))
    if (!job) throw new Problem('This backup result is no longer available.', 404)
    if (!job.finished) {
      const signal = c.req.raw.signal
      await new Promise<void>((resolve) => {
        const wake = () => resolve()
        const set = waiting.get(job.id) ?? new Set()
        waiting.set(job.id, set.add(wake))
        signal.addEventListener('abort', () => {
          set.delete(wake)
          resolve()
        })
      })
    }
    return c.json(job)
  })
}
