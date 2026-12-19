import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button } from '@ghoul/ui'
import type { BackupJob } from '../../api/backups.ts'
import type { Report, Status } from '../../../packages/backup/owner.ts'
import { api, describe, post } from '../client.ts'
import { Disclosure } from '../ghoul/index.ts'
import { Stamp } from '../activity/shared.tsx'
import { Problem } from '../accounts/common.tsx'
import './backups.css'

type Data = { status: Status; jobs: BackupJob[] }
const count = new Intl.NumberFormat()
const plural = (n: number, one: string, many = one + 's') =>
  count.format(n) + ' ' + (n === 1 ? one : many)
// fetch rejects with a TypeError when the Instance cannot be reached at all.
const reason = (cause: unknown) =>
  cause instanceof TypeError ? 'Could not reach Rinkie.' : describe(cause)

function facts(report: Report) {
  return [
    report.kind === 'physical' ? 'Stopped-home copy' : report.kind === 'rink' ? 'Rink copy' : '',
    'files' in report && typeof report.files === 'number' ? plural(report.files, 'file') : '',
    'rows' in report ? plural(report.rows, 'database row') : '',
    'migrations' in report ? plural(report.migrations, 'migration') : '',
  ].filter(Boolean)
}

function Job({ job }: { job: BackupJob }) {
  const verb = job.action === 'backup' ? 'Backup' : 'Verification'
  if (!job.finished)
    return (
      <li className="bk-job" aria-busy="true">
        <strong>{job.action === 'backup' ? 'Backing up…' : 'Verifying newest backup…'}</strong>
        <small>
          Started <Stamp value={job.started} />
        </small>
      </li>
    )
  if (job.error)
    return (
      <li className="bk-job">
        <strong>{verb} failed</strong>
        <Problem>
          {job.error}
          <small>
            <Stamp value={job.finished} />
          </small>
        </Problem>
      </li>
    )
  const list = job.report ? facts(job.report) : []
  const created = job.report && 'created' in job.report ? job.report.created : undefined
  return (
    <li className="bk-job">
      <strong>{job.action === 'backup' ? 'Backed up and verified' : 'Verified'}</strong>
      <span className="bk-name">{job.name}</span>
      <small>{list.join(' · ')}</small>
      <small>
        {created && (
          <>
            Created <Stamp value={created} />
          </>
        )}
        {job.action === 'verify' && (
          <>
            {created && ' · '}
            Checked <Stamp value={job.finished} />
          </>
        )}
      </small>
    </li>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Setup() {
  return (
    <section className="bk-setup">
      <div>
        <h3>Backups aren’t set up yet</h3>
        <p>
          Ask the person who manages Rinkie to turn on encrypted backups on the computer running
          Rinkie.
        </p>
      </div>
      <Disclosure summary="How backups work">
        <p>
          Choose where to store backups and how often to run them. Keep the recovery key somewhere
          safe and separate from the backups. You won’t need to enter it here.
        </p>
        <p>
          Once set up, you can start a backup here or verify the newest copy. Backups made another
          way will keep running.
        </p>
      </Disclosure>
    </section>
  )
}

export function Backups() {
  const [data, setData] = useState<Data>()
  const [error, setError] = useState<string>()
  const [starting, setStarting] = useState<BackupJob['action']>()
  const [startError, setStartError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => setAttempt((a) => a + 1), [])
  useEffect(() => {
    const abort = new AbortController()
    api<Data>('backups', 'GET', undefined, abort.signal)
      .then((next) => {
        setData(next)
        setError(undefined)
      })
      .catch((cause) => {
        if (!abort.signal.aborted) setError(reason(cause))
      })
    return () => abort.abort()
  }, [attempt])
  // Wait for running work on the Instance. It continues if this view closes.
  const running = data?.jobs.filter((j) => !j.finished).map((j) => j.id) ?? []
  const waitFor = running.join()
  useEffect(() => {
    if (!waitFor) return
    const abort = new AbortController()
    Promise.race(
      waitFor
        .split(',')
        .map((id) => api<BackupJob>('backups/' + id, 'GET', undefined, abort.signal)),
    )
      .then(reload)
      .catch(() => {
        if (abort.signal.aborted) return
        // Running results live in the API process. Show nothing stale until it answers again.
        setData(undefined)
        setError('Lost contact with Rinkie while it was working. Try again to see the backups.')
      })
    return () => abort.abort()
  }, [waitFor, reload])
  async function start(action: BackupJob['action']) {
    setStarting(action)
    setStartError(undefined)
    try {
      const job = await post<BackupJob>('backups', { action })
      setData((d) => d && { ...d, jobs: [job, ...d.jobs] })
    } catch (cause) {
      setStartError(reason(cause))
    } finally {
      setStarting(undefined)
    }
  }
  const status = data?.status
  const busy = (action: BackupJob['action']) =>
    starting === action || !!data?.jobs.some((j) => j.action === action && !j.finished)
  return (
    <div className="bk">
      {error && (
        <div className="bk-line">
          <Problem>{error}</Problem>
          <Button variant="quiet" size="small" onClick={reload}>
            Try again
          </Button>
        </div>
      )}
      {!status ? (
        !error && <p className="bk-note">Reading the backup configuration…</p>
      ) : !status.configured ? (
        <Setup />
      ) : (
        <>
          <p className="bk-note">
            Encrypted backups of all Rinkie data go to the destination in its backup configuration.
            Verifying reads the entire archive with the recovery key. Rehearse a restore before
            relying on it.
          </p>
          {status.problem && (
            <Problem>{status.problem} Fix the backup configuration and restart Rinkie.</Problem>
          )}
          {status.destination && (
            <dl className="bk-facts">
              <Fact label="Destination">
                {status.destination.kind === 'folder' ? (
                  <>
                    <span>Folder</span>
                    <small className="bk-path">{status.destination.path}</small>
                  </>
                ) : (
                  <>
                    <span>S3-compatible storage</span>
                    <small className="bk-path">
                      {[
                        status.destination.host,
                        [status.destination.bucket, status.destination.prefix]
                          .filter(Boolean)
                          .join('/'),
                      ].join(' · ')}
                    </small>
                  </>
                )}
              </Fact>
              <Fact label="Recovery key">
                {status.key ? <Problem>{status.key}</Problem> : 'Ready'}
              </Fact>
              <Fact label="Automatic">
                {!status.schedule ? (
                  'Not scheduled'
                ) : status.schedule.problem ? (
                  <Problem>{status.schedule.problem}</Problem>
                ) : (
                  <>
                    <span>
                      Next <Stamp value={status.schedule.next!} />
                    </span>
                    <small>
                      {status.schedule.keepLast
                        ? 'Keeps the newest ' +
                          plural(status.schedule.keepLast, 'automatic backup') +
                          ' in its series'
                        : 'Keeps every backup'}
                    </small>
                  </>
                )}
              </Fact>
              <Fact label="Backups">
                {status.archives?.problem ? (
                  <Problem>{status.archives.problem}</Problem>
                ) : status.archives?.newest ? (
                  <>
                    <span>
                      {count.format(status.archives.count)} · newest{' '}
                      {status.archives.newest.modified ? (
                        <Stamp value={status.archives.newest.modified} />
                      ) : (
                        status.archives.newest.name
                      )}
                    </span>
                    {status.archives.others > 0 && (
                      <small>
                        {plural(status.archives.others, 'other file')} in the destination
                      </small>
                    )}
                  </>
                ) : (
                  'None yet'
                )}
              </Fact>
            </dl>
          )}
          {status.destination && (
            <div className="bk-actions">
              <div className="bk-line">
                {/* aria-disabled keeps keyboard focus on the button while its job runs. */}
                <Button
                  aria-disabled={busy('backup') || undefined}
                  onClick={() => !busy('backup') && start('backup')}
                >
                  {busy('backup') ? 'Backing up…' : 'Back up now'}
                </Button>
                <Button
                  variant="outline"
                  disabled={!status.archives?.newest}
                  aria-disabled={busy('verify') || undefined}
                  onClick={() => !busy('verify') && start('verify')}
                >
                  {busy('verify') ? 'Verifying…' : 'Verify newest'}
                </Button>
              </div>
              {startError && <Problem>{startError}</Problem>}
              <small>
                Back up now saves a new archive and never removes another.
                {status.destination.kind === 's3' &&
                  ' Each backup uploads to ' +
                    status.destination.host +
                    ' and downloads once to compare. Verifying downloads the newest backup. The provider may charge for storage and transfer.'}
              </small>
            </div>
          )}
          {data.jobs.length > 0 && (
            <section aria-labelledby="bk-recent">
              <h3 id="bk-recent">Since Rinkie started</h3>
              <ul className="bk-jobs" aria-live="polite">
                {data.jobs.map((job) => (
                  <Job key={job.id} job={job} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}
