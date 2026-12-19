import type { Ref } from 'react'
import { Button } from '@ghoul/ui'
import { LoaderCircle, Monitor, Pause, Play, Reply, RotateCcw, Square } from 'lucide-react'
import type { Run, RunAction } from '../../../packages/contracts/index.ts'

// One labeled row of controls for a piece of work, shared by Activity and the Slug profile.
export function RunTools({
  run,
  busy,
  change,
  editing,
  redirect,
  onRedirect,
  computer,
}: {
  run: Run
  busy: boolean
  change(action: RunAction): void
  editing: boolean
  redirect?: Ref<HTMLButtonElement>
  onRedirect(): void
  computer?: () => void
}) {
  const stop = 'Stop this work and its active branches'
  const toggle =
    run.state === 'paused' ? 'resume' : ['running', 'queued'].includes(run.state) ? 'pause' : null
  return (
    <div className="act-tools">
      {toggle && (
        <Button size="small" variant="quiet" disabled={busy} onClick={() => change(toggle)}>
          {toggle === 'resume' ? <Play size={13} aria-hidden /> : <Pause size={13} aria-hidden />}
          {toggle === 'resume' ? 'Resume' : 'Pause'}
        </Button>
      )}
      {run.state === 'failed' && (
        <Button size="small" variant="quiet" disabled={busy} onClick={() => change('retry')}>
          <RotateCcw size={13} aria-hidden />
          Retry
        </Button>
      )}
      <Button
        size="small"
        variant="quiet"
        ref={redirect}
        disabled={busy || editing}
        onClick={onRedirect}
      >
        <Reply size={13} aria-hidden />
        Redirect
      </Button>
      <Button
        size="small"
        variant="quiet"
        disabled={busy}
        aria-label={stop}
        title={stop}
        onClick={() => change('stop')}
      >
        <Square size={13} aria-hidden />
        Stop
      </Button>
      {computer && (
        <Button size="small" variant="quiet" onClick={computer}>
          <Monitor size={13} aria-hidden />
          Computer
        </Button>
      )}
      {busy && (
        <LoaderCircle className="rk-pending" size={15} role="status" aria-label="Updating work" />
      )}
    </div>
  )
}
