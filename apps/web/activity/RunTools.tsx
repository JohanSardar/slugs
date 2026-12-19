import type { ReactNode, Ref } from 'react'
import { Monitor, Pause, Play, Reply, RotateCcw, ScanSearch, Square } from 'lucide-react'
import type { Run, RunAction } from '../../../packages/contracts/index.ts'
import { useApp } from '../client.ts'
import { progress, reviewFor } from '../instance.ts'

// One labeled row of controls for a piece of work, shared by Activity and the Rink profile.
export function RunTools({
  run,
  busy,
  change,
  editing,
  redirect,
  onRedirect,
  computer,
  children,
}: {
  run: Run
  busy: boolean
  change(action: RunAction): void
  editing: boolean
  redirect?: Ref<HTMLButtonElement>
  onRedirect(): void
  computer?: () => void
  children?: ReactNode
}) {
  const stop =
    run.kind === 'check' ? 'Stop work and review' : 'Stop this work and its active branches'
  const toggle =
    run.state === 'paused' ? 'resume' : ['running', 'queued'].includes(run.state) ? 'pause' : null
  return (
    <div className="act-tools">
      {toggle && (
        <button type="button" disabled={busy} onClick={() => change(toggle)}>
          {toggle === 'resume' ? <Play size={13} aria-hidden /> : <Pause size={13} aria-hidden />}
          {toggle === 'resume' ? 'Resume' : 'Pause'}
        </button>
      )}
      {run.state === 'failed' && (
        <button type="button" disabled={busy} onClick={() => change('retry')}>
          <RotateCcw size={13} aria-hidden />
          Retry
        </button>
      )}
      {run.kind !== 'check' && !editing && (
        <button type="button" ref={redirect} disabled={busy} onClick={onRedirect}>
          <Reply size={13} aria-hidden />
          Redirect
        </button>
      )}
      <button
        type="button"
        disabled={busy}
        aria-label={stop}
        title={stop}
        onClick={() => change('stop')}
      >
        <Square size={13} aria-hidden />
        Stop
      </button>
      {computer && (
        <button type="button" onClick={computer}>
          <Monitor size={13} aria-hidden />
          Computer
        </button>
      )}
      {children}
    </div>
  )
}

// The independent review of work that is being checked.
export function ReviewTool({ run, go }: { run: Run; go(id: string): void }) {
  const { state } = useApp()
  const review = reviewFor(run, state)
  if (!review) return null
  const label = 'Open review for ' + run.title + ' · ' + progress(run, state)
  return (
    <button type="button" aria-label={label} title={label} onClick={() => go(review.id)}>
      <ScanSearch size={13} aria-hidden />
      Review
    </button>
  )
}
