import { hasSetupAccess, offersSetupAction } from '../../../packages/contracts/connections.ts'
import { useRef, useState } from 'react'
import { Button, Dialog } from '@ghoul/ui'
import { Folder, Monitor } from 'lucide-react'
import type { ChatSetup, Decision, Run } from '../../../packages/contracts/index.ts'
import { catalog } from '../../../packages/connectors/catalog.ts'
import { describe, post, useApp } from '../client.ts'
import { AppMark } from './mark.tsx'
import { matches, status } from './catalog.tsx'
import { Connections } from './connections.tsx'
import { ChoiceMenu } from './choice.tsx'

/** Sign in over the originating chat. Leaving this dialog does not answer the
 * question. The server rechecks the service, permissions and pending revision. */
export function ChatSetupAction({
  decision,
  run,
  setup,
  reply,
}: {
  decision: Decision
  run: Run
  setup: ChatSetup
  reply: () => void
}) {
  const { state, open, refresh } = useApp()
  const [dialog, show] = useState(false)
  const [error, fail] = useState('')
  const [pending, setPending] = useState(false)
  const [picked, pick] = useState('')
  const sending = useRef(false)
  const machine = setup.kind === 'machine'
  const choose = setup.kind === 'custom' || (machine && setup.id === 'machine')
  const choices = machine ? state.machines : state.connections.filter((a) => a.kind === setup.id)
  const target = choose && choices.some((a) => a.id === picked) ? picked : setup.id
  const storage = machine ? state.machines.find((m) => m.id === target) : undefined
  const access = storage?.grants[run.rink]
  const active =
    storage && (!storage.folder || (storage.folder.active && storage.folder.online !== false))
  const canContinue = active && access && (!setup.write || access === 'write')
  const app = catalog.find((a) => a.id === setup.id)
  const accounts = state.connections.filter((a) =>
    setup.kind === 'app' ? app && matches(a, app) : a.id === target,
  )
  const computer = setup.kind === 'computer'
  const connected = accounts.filter((a) => status(a) === 'Connected')
  const ready = connected.filter((a) => hasSetupAccess(a, run.rink, setup))
  const action = choose
    ? 'Connect '
    : connected.length || storage
      ? 'Review access to '
      : accounts.length
        ? 'Reconnect '
        : 'Connect '
  const folder = machine || setup.id === 'webdav' || accounts.some((a) => a.kind === 'webdav')
  const needsPermission = (active && !canContinue) || (connected.length && !ready.length)
  const permission = setup.write ? 'read and write' : 'read'
  const label = computer ? 'Set up computer' : action + setup.label
  async function resume(setupId: string) {
    if (sending.current) return
    sending.current = true
    setPending(true)
    fail('')
    try {
      await post('decisions/' + encodeURIComponent(decision.id), { setupId })
      show(false)
    } catch (cause) {
      fail(describe(cause))
    } finally {
      await refresh()
      sending.current = false
      setPending(false)
    }
  }
  return (
    <div className="act-answers">
      <Button
        size="small"
        variant="quiet"
        onClick={() => {
          if (computer) open('computers', setup.id, decision.id)
          else {
            fail('')
            show(true)
          }
        }}
      >
        {computer ? (
          <Monitor size={16} />
        ) : folder ? (
          <Folder size={16} />
        ) : (
          <AppMark id={app?.id ?? setup.id} category={app?.category} />
        )}
        {label}
      </Button>
      <Button variant="quiet" size="small" onClick={reply}>
        Reply instead
      </Button>
      {dialog && (
        <Dialog title={label} open onClose={() => show(false)}>
          <div className="oa rk-stack">
            {choose && choices.length > 0 && (
              <ChoiceMenu
                label="Connection"
                value={target}
                options={[
                  [setup.id, 'Add a connection'],
                  ...choices.map((a): [string, string] => [a.id, a.name]),
                ]}
                onChange={(id) => {
                  fail('')
                  pick(id)
                }}
              />
            )}
            <Connections
              initialApp={target}
              setupFor={run.rink}
              onConnected={(account) => {
                if (choose) pick(account.id)
                if (
                  'kind' in account &&
                  status(account) === 'Connected' &&
                  hasSetupAccess(account, run.rink, setup)
                )
                  void resume(account.id)
              }}
            />
            {!!needsPermission && (
              <p role="status">
                {folder
                  ? 'This request needs ' + permission + ' access for this Rink.'
                  : connected.some((a) => offersSetupAction(a, setup))
                    ? 'This request needs ' + permission + ' access for your Rinks.'
                    : 'This sign-in doesn’t include the requested action. Check the app’s permissions.'}
              </p>
            )}
            {error && <p role="alert">{error}</p>}
            {canContinue && (
              <Button disabled={pending} onClick={() => void resume(storage.id)}>
                Continue
              </Button>
            )}
            {ready.map((a) => (
              <Button key={a.id} disabled={pending} onClick={() => void resume(a.id)}>
                {choose ? 'Continue' : 'Continue with ' + (a.providerLabel || a.name)}
              </Button>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  )
}
