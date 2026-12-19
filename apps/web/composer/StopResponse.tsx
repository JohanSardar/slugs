import { useState } from 'react'
import { Button, Dialog } from '@ghoul/ui'
import type { Run } from '../../../packages/contracts/index.ts'
import { describe, post, useApp } from '../client.ts'
import { fileInfo } from '../editor.ts'
import { progress, running } from '../instance.ts'
import { slugName } from '../profile/types.ts'
import { Mark } from '../Mark.tsx'

/** The button and keyboard shortcut both act in the focused conversation. */
export function useStopResponse(chat: string | undefined, focus: () => void) {
  const { state, refresh, toast } = useApp()
  const [choices, choose] = useState<Run[]>()
  const open = state.runs.filter((r) => r.chat === chat && r.kind === 'chat' && running(r))
  const active = open.filter((r) => r.state === 'running')
  function stopOne(run: Run) {
    choose(undefined)
    requestAnimationFrame(focus)
    void post('runs/' + run.id, { action: 'stop', revision: run.revision })
      .then(refresh)
      .catch((e) => toast(describe(e)))
  }
  function stop() {
    const targets = active.length ? active : open
    if (!targets.length) return false
    if (targets.length === 1) stopOne(targets[0])
    else choose(targets)
    return true
  }
  function request(run: Run) {
    const m = state.messages.find((m) => m.id === run.origin)
    const files = m?.parts.flatMap((p) =>
      p.type === 'file' ? [p.label || fileInfo(state, p)?.name] : [],
    )
    return [run.correction || m?.body, ...(files ?? [])].filter(Boolean).join(' · ') || run.title
  }
  const first = choices?.[0]
  const shared = first?.origin && choices?.every((r) => r.origin === first.origin && !r.correction)
  const stopDialog = choices && (
    <Dialog title="Which response should stop?" open onClose={() => choose(undefined)}>
      {shared && <div className="rk-stop-request">{request(first)}</div>}
      {choices.map((choice) => {
        // Keep targets in place even when they finish while the dialog is open.
        const run = state.runs.find((r) => r.id === choice.id)
        const slug = !choice.routing && state.slugs.find((r) => r.id === choice.slug)
        const name = slug ? slugName(slug, state.slugs) : choice.title
        const changed = run && (run.revision !== choice.revision || run.routing !== choice.routing)
        const label = shared ? '' : request(choice)
        return (
          <div key={choice.id} className="rk-stop-response">
            {shared && slug && <Mark slug={slug} size={22} decorative />}
            <div>
              <strong>{name}</strong>
              <span className="rk-muted">
                {' '}
                · {changed ? 'Updated' : run ? progress(run, state) : 'Finished'}
              </span>
              {label && <div className="rk-stop-request">{label}</div>}
            </div>
            <Button
              variant="outline"
              size="small"
              disabled={!run || changed || !running(run)}
              aria-label={'Stop ' + name + (label ? ' · ' + label : '')}
              onClick={() => stopOne(choice)}
            >
              Stop
            </Button>
          </div>
        )
      })}
    </Dialog>
  )
  return { responding: active.length > 0, stop, stopDialog }
}
