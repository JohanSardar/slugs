import { Button } from '@ghoul/ui'
import { Folder } from 'lucide-react'
import type { InstanceState } from '../../../packages/contracts/index.ts'
import { post, useApp } from '../client.ts'
import { useRequest } from './common.tsx'

type Machine = InstanceState['machines'][number]

export function FolderAction({
  machine,
  added,
}: {
  machine?: Machine
  added?: (id: string) => void
}) {
  const { state, refresh } = useApp()
  const { busy, run, error } = useRequest()
  const folder = machine?.folder
  const active = folder?.active
  // A Mac that restarted while sharing with a remote Instance can choose its folder again.
  const waiting = active && folder?.online === false
  const choose =
    (!active || waiting) && folder?.mine !== false ? window.rinkieDesktop?.shareFolder : undefined
  if (!active && !choose) return null

  async function stop() {
    if (!machine) return
    try {
      await post('machines/' + encodeURIComponent(machine.id) + '/stop', {
        version: machine.version,
      })
    } finally {
      await refresh()
    }
  }
  async function share() {
    if (!choose) return
    const resume = machine && { id: machine.id, version: machine.version }
    const result = await choose(state.device, resume)
    if (result === 'cancelled') return
    if ('error' in result) {
      await refresh()
      throw Error(result.error)
    }
    if (!(await refresh())) throw Error('Refresh Connections to check the current sharing status.')
    added?.(result.id)
  }
  return (
    <>
      {choose && (
        <Button
          data-share-folder=""
          size="small"
          variant="quiet"
          aria-disabled={busy}
          aria-busy={busy}
          onClick={() => run(share)}
        >
          {!machine && <Folder size={14} aria-hidden />}
          {machine ? 'Choose folder again…' : 'Share a folder from this Mac'}
        </Button>
      )}
      {active && (
        <Button
          size="small"
          variant="quiet"
          aria-disabled={busy}
          aria-busy={busy}
          onClick={() => run(stop)}
        >
          Stop sharing
        </Button>
      )}
      {error}
    </>
  )
}

export function FolderDetails({ folder }: { folder: NonNullable<Machine['folder']> }) {
  const remote = folder.online !== undefined
  const here = !!window.rinkieDesktop?.shareFolder && folder.mine !== false
  return (
    <div className="oa-stack">
      {folder.path && <small dir="auto">{folder.path}</small>}
      <p role="status">
        {!remote
          ? folder.active
            ? 'Sharing continues when you close the window. Stop sharing or quit Rinkie to pause it and keep your settings.'
            : here
              ? 'Sharing is off. Choose the same folder again to resume with the access below until you quit Rinkie.'
              : 'Sharing is off. Choose the same folder in Rinkie on the Mac to resume.'
          : folder.active && folder.online
            ? 'Shared from a Mac while Rinkie stays open there. Stop sharing or quit Rinkie on the Mac to pause it and keep your settings.'
            : folder.active
              ? 'The Mac is offline. It reconnects on its own while Rinkie stays open there. Rinks can’t reach this folder until then.' +
                (here ? ' If you restarted Rinkie, choose the same folder again.' : '')
              : here
                ? 'Sharing is off. Choose the same folder again to resume with the access below until you quit Rinkie.'
                : 'Sharing is off. Choose the same folder again in Rinkie on the Mac that shared it to resume.'}
      </p>
    </div>
  )
}
